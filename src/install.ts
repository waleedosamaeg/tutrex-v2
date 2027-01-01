import * as fs from "node:fs";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { TutrexError, nowIso } from "./errors.js";
import { atomicWriteFile, sha256File, writeJsonFile } from "./atomic.js";
import { installRoot, homeDir, packageRoot, userDataRoot } from "./paths.js";
import { runCaptureSync } from "./run.js";
import { tutrexVersion, compareVersions } from "./version.js";

export interface InstallationRecord {
  productVersion: string;
  runtimeVersion: string;
  currentVersion: string;
  previousVersion: string | null;
  installRoot: string;
  channel: string;
  installedAt: string;
  history: Array<{ version: string; at: string; event: string }>;
}

const MARKER = ".tutrex-install-root";

export function launcherScript(installRootDir: string, version: string, platform: string = process.platform): { relPath: string; content: string } {
  const versionDir = path.join(installRootDir, "versions", version);
  if (platform === "win32") {
    const content = [
      "@echo off",
      `set "TUTREX_VERSION_DIR=%~dp0..\\versions\\${version}"`,
      `"%TUTREX_VERSION_DIR%\\runtime\\node.exe" "%TUTREX_VERSION_DIR%\\app\\dist\\cli.js" %*`,
      "exit /b %ERRORLEVEL%",
      "",
    ].join("\r\n");
    return { relPath: path.join("bin", "tutrex.cmd"), content };
  }
  const content = [
    "#!/bin/sh",
    `DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)`,
    `exec "$DIR/../versions/${version}/runtime/node" "$DIR/../versions/${version}/app/dist/cli.js" "$@"`,
    "",
  ].join("\n");
  void versionDir;
  return { relPath: path.join("bin", "tutrex"), content };
}

export function readInstallationRecord(root: string = installRoot()): InstallationRecord | null {
  const p = path.join(root, "installation.json");
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, "utf8")) as InstallationRecord;
}

function writeLauncher(root: string, version: string, platform: string): void {
  const { relPath, content } = launcherScript(root, version, platform);
  const dest = path.join(root, relPath);
  atomicWriteFile(dest, content);
  if (platform !== "win32") {
    try { fs.chmodSync(dest, 0o755); } catch { /* best effort */ }
  }
}

/**
 * Install a staged release directory (containing app/ and runtime/) into the
 * per-user install root as versions/<version>, preserving any previous
 * version for rollback. Refuses unsafe roots. Never modifies PATH.
 */
export function installFromStaged(stagedDir: string, opts: {
  root?: string;
  platform?: string;
  runtimeVersion?: string;
  channel?: string;
} = {}): InstallationRecord {
  const root = opts.root ?? installRoot();
  const platform = opts.platform ?? process.platform;
  const appDir = path.join(stagedDir, "app");
  const runtimeDir = path.join(stagedDir, "runtime");
  if (!fs.existsSync(path.join(appDir, "dist", "cli.js"))) {
    throw new TutrexError(`staged directory "${stagedDir}" does not contain app/dist/cli.js — is this a TUTREX release archive?`, "E_VALIDATION");
  }
  const nodeExe = platform === "win32" ? path.join(runtimeDir, "node.exe") : path.join(runtimeDir, "node");
  if (!fs.existsSync(nodeExe)) {
    throw new TutrexError(`staged directory "${stagedDir}" is missing the bundled runtime (${path.basename(nodeExe)})`, "E_VALIDATION");
  }
  let version = tutrexVersion();
  const versionFile = path.join(stagedDir, "VERSION");
  if (fs.existsSync(versionFile)) {
    const v = fs.readFileSync(versionFile, "utf8").trim();
    if (v) version = v;
  }
  fs.mkdirSync(root, { recursive: true });
  atomicWriteFile(path.join(root, MARKER), "tutrex-install-root\n");
  const prev = readInstallationRecord(root);
  const versionsDir = path.join(root, "versions");
  const destVersion = path.join(versionsDir, version);
  const staging = path.join(root, `.staging-${version}-${Date.now()}`);
  try {
    fs.mkdirSync(staging, { recursive: true });
    copyTree(appDir, path.join(staging, "app"));
    copyTree(runtimeDir, path.join(staging, "runtime"));
    // Smoke-test the staged runtime before activating anything.
    const smokeNode = platform === "win32" ? path.join(staging, "runtime", "node.exe") : path.join(staging, "runtime", "node");
    const smokeCli = path.join(staging, "app", "dist", "cli.js");
    const res = runCaptureSync(smokeNode, [smokeCli, "--version"], { timeoutMs: 15000 });
    if (res.code !== 0 || !res.stdout.includes(version)) {
      throw new TutrexError(`staged runtime failed its --version smoke test (exit ${res.code}): ${(res.stderr || res.stdout).trim().slice(0, 300)}`, "E_INSTALL");
    }
    if (fs.existsSync(destVersion)) fs.rmSync(destVersion, { recursive: true, force: true });
    fs.mkdirSync(versionsDir, { recursive: true });
    moveTreeWithRetry(staging, destVersion);
  } catch (e) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw e;
  }
  writeLauncher(root, version, platform);
  let runtimeVersion = opts.runtimeVersion ?? "bundled";
  try {
    const res = runCaptureSync(nodeExe, ["--version"], { timeoutMs: 8000 });
    runtimeVersion = res.stdout.trim().replace(/^v/, "") || runtimeVersion;
  } catch { /* keep label */ }
  const record: InstallationRecord = {
    productVersion: version,
    runtimeVersion,
    currentVersion: version,
    previousVersion: prev && prev.currentVersion !== version ? prev.currentVersion : prev?.previousVersion ?? null,
    installRoot: root,
    channel: opts.channel ?? "release-archive",
    installedAt: nowIso(),
    history: [...(prev?.history ?? []), { version, at: nowIso(), event: "installed" }],
  };
  writeJsonFile(path.join(root, "installation.json"), record);
  return record;
}

export function rollbackInstall(opts: { root?: string; platform?: string } = {}): InstallationRecord {
  const root = opts.root ?? installRoot();
  const platform = opts.platform ?? process.platform;
  const record = readInstallationRecord(root);
  if (!record?.previousVersion) throw new TutrexError("no previous version recorded for rollback", "E_NOT_FOUND");
  const target = path.join(root, "versions", record.previousVersion);
  if (!fs.existsSync(target)) throw new TutrexError(`previous version directory missing: ${target}`, "E_NOT_FOUND");
  const previous = record.currentVersion;
  writeLauncher(root, record.previousVersion, platform);
  const updated: InstallationRecord = {
    ...record,
    currentVersion: record.previousVersion,
    previousVersion: previous,
    history: [...record.history, { version: record.previousVersion, at: nowIso(), event: "rollback" }],
  };
  writeJsonFile(path.join(root, "installation.json"), updated);
  return updated;
}

export function uninstallInstall(opts: { root?: string; approve?: boolean } = {}): { removed: string[] } {
  const root = opts.root ?? installRoot();
  if (!opts.approve) throw new TutrexError("uninstall requires explicit approval (--approve). This removes only the TUTREX installation root; projects and the global Skills library are preserved.", "E_APPROVAL_REQUIRED", 5);
  if (!fs.existsSync(path.join(root, MARKER))) {
    throw new TutrexError(`refusing to uninstall: "${root}" has no ${MARKER} marker (not a TUTREX installation root)`, "E_VALIDATION");
  }
  const removed: string[] = [];
  for (const child of ["bin", "versions", "installation.json", MARKER]) {
    const p = path.join(root, child);
    if (fs.existsSync(p)) {
      fs.rmSync(p, { recursive: true, force: true });
      removed.push(p);
    }
  }
  return { removed };
}

/**
 * Preferred tar executable. On Windows, Git's GNU tar often precedes the
 * system bsdtar on PATH and misparses drive-letter paths (`D:\...`) as
 * remote hosts ("Cannot connect to D:"). Prefer System32\tar.exe there.
 */
export function systemTarCommand(): string {
  if (process.platform === "win32") {
    const candidate = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe");
    if (fs.existsSync(candidate)) return candidate;
  }
  return "tar";
}

/** Extract a release archive (tar/tar.gz/zip via the system tar). */
export function extractArchive(archivePath: string, destDir: string): void {
  fs.mkdirSync(destDir, { recursive: true });
  // POSIX tar and Windows bsdtar both handle zip/gz via `tar -xf`.
  const res = spawnSync(systemTarCommand(), ["-xf", archivePath, "-C", destDir], { encoding: "utf8", shell: false, timeout: 120000 });
  if (res.status !== 0) {
    throw new TutrexError(`failed to extract archive with system tar: ${(res.stderr ?? "").trim().slice(0, 400)}`, "E_INSTALL");
  }
}

/** Locate app/+runtime/ inside an extracted archive (optionally nested one level). */
export function findStagedRoot(extractedDir: string): string {
  const direct = (d: string) => fs.existsSync(path.join(d, "app", "dist", "cli.js"));
  if (direct(extractedDir)) return extractedDir;
  for (const entry of fs.readdirSync(extractedDir, { withFileTypes: true })) {
    if (entry.isDirectory() && direct(path.join(extractedDir, entry.name))) {
      return path.join(extractedDir, entry.name);
    }
  }
  throw new TutrexError(`extracted archive "${extractedDir}" does not contain a TUTREX app/dist/cli.js`, "E_VALIDATION");
}

export function verifyArchiveChecksum(archivePath: string, checksumsFile?: string): void {
  const sumsPath = checksumsFile ?? path.join(path.dirname(archivePath), "SHA256SUMS");
  if (!fs.existsSync(sumsPath)) {
    // A checksum file is expected next to release artifacts; when updating from
    // a local file without one, the caller must have approved knowingly.
    throw new TutrexError(`checksum file not found (${sumsPath}); refusing to install an unverified archive`, "E_CHECKSUM");
  }
  const wanted = sha256File(archivePath);
  const lines = fs.readFileSync(sumsPath, "utf8").split(/\r?\n/);
  const base = path.basename(archivePath);
  const line = lines.find((l) => l.includes(base));
  if (!line) throw new TutrexError(`no checksum entry for ${base} in ${sumsPath}`, "E_CHECKSUM");
  const expected = line.trim().split(/\s+/)[0].toLowerCase();
  if (expected !== wanted) {
    throw new TutrexError(`SHA-256 mismatch for ${base}: expected ${expected}, got ${wanted}. Refusing to install.`, "E_CHECKSUM");
  }
}

/**
 * Move a staged tree into place. On Windows a just-copied node.exe can be
 * briefly locked by antivirus/indexer scans, making rename fail with EPERM;
 * retry briefly, then fall back to copy-then-delete.
 */
export function moveTreeWithRetry(src: string, dest: string): void {
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      fs.renameSync(src, dest);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES") throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
    }
  }
  copyTree(src, dest);
  fs.rmSync(src, { recursive: true, force: true });
}

export function copyTree(src: string, dest: string): void {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyTree(s, d);
    else if (entry.isFile()) {
      fs.copyFileSync(s, d);
      if (process.platform !== "win32" && (entry.name === "node" || entry.name === "tutrex")) {
        try { fs.chmodSync(d, 0o755); } catch { /* best effort */ }
      }
    }
  }
}

/**
 * PATH modification plan. Returns what WOULD change; actual modification only
 * happens when approve=true. Unix: appends a marker block to the shell rc in
 * the (possibly test-overridden) home dir. Windows: user PATH via powershell -Command.
 */
export function planUserPathChange(opts: { binDir: string; platform?: string; env?: NodeJS.ProcessEnv; home?: string; approve?: boolean; shellName?: string }): { modified: boolean; description: string; plan: string[] } {
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;
  const home = opts.home ?? homeDir(env);
  const plan: string[] = [];
  let description = "";
  if (platform === "win32") {
    description = `Add ${opts.binDir} to the user PATH (HKCU Environment) via PowerShell SetEnvironmentVariable. No global/machine PATH change.`;
    plan.push(`powershell -NoProfile -Command "[Environment]::SetEnvironmentVariable('Path', [Environment]::GetEnvironmentVariable('Path','User') + ';${opts.binDir.replace(/'/g, "''")}', 'User')"`);
    if (opts.approve) {
      const script = `[Environment]::SetEnvironmentVariable('Path', [Environment]::GetEnvironmentVariable('Path','User') + ';${opts.binDir.replace(/'/g, "''")}', 'User')`;
      const res = runCaptureSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], { timeoutMs: 15000, env });
      if (res.code !== 0) throw new TutrexError(`failed to update user PATH: ${(res.stderr ?? "").trim().slice(0, 300)}`, "E_INSTALL");
      return { modified: true, description, plan };
    }
    return { modified: false, description, plan };
  }
  const shellName = (opts.shellName ?? (env.SHELL ? path.basename(env.SHELL) : "bash")).toLowerCase();
  const rcName = shellName.includes("zsh") ? ".zshrc" : shellName.includes("fish") ? ".config/fish/config.fish" : ".bashrc";
  const rcPath = path.join(home, rcName);
  description = `Append a TUTREX bin export to ${rcPath} (backed up first).`;
  plan.push(`append to ${rcPath}: export PATH="${opts.binDir}:$PATH"`);
  if (opts.approve) {
    if (fs.existsSync(rcPath)) {
      const backup = `${rcPath}.tutrex-backup-${Date.now()}`;
      fs.copyFileSync(rcPath, backup);
    }
    fs.mkdirSync(path.dirname(rcPath), { recursive: true });
    const existing = fs.existsSync(rcPath) ? fs.readFileSync(rcPath, "utf8") : "";
    if (!existing.includes(opts.binDir)) {
      // The rc line is later sourced by a shell: escape everything that
      // stays special inside double quotes so a crafted directory name
      // ($(...) / backticks) cannot execute when the shell starts.
      const esc = opts.binDir.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\$/g, "\\$").replace(/`/g, "\\`");
      const block = `\n# TUTREX (added by tutrex installer)\nexport PATH="${esc}:$PATH"\n`;
      atomicWriteFile(rcPath, existing + block);
    }
    return { modified: true, description, plan };
  }
  return { modified: false, description, plan };
}

export async function checkLatestRelease(repo: string, apiBase?: string, timeoutMs?: number): Promise<Record<string, unknown>> {
  const base = (apiBase ?? process.env.TUTREX_GITHUB_API_BASE ?? "https://api.github.com").replace(/\/+$/, "");
  const url = `${base}/repos/${repo}/releases/latest`;
  const res = await fetch(url, {
    headers: { "User-Agent": "tutrex", Accept: "application/vnd.github+json" },
    ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
  });
  if (!res.ok) throw new TutrexError(`update check failed: HTTP ${res.status} from ${url}`, "E_NETWORK");
  return (await res.json()) as Record<string, unknown>;
}

export interface ReleaseAsset {
  name: string;
  size?: number;
  browser_download_url?: string;
  [key: string]: unknown;
}

export interface SelfUpdatePlan {
  currentVersion: string;
  latestVersion: string;
  latestTag: string;
  upToDate: boolean;
  target: string;
  archive?: ReleaseAsset;
  checksums?: ReleaseAsset;
  assetNames: string[];
}

/** Default updates repository from package.json "repository" (owner/repo), or null. */
export function repositorySlugFromPackageJson(): string | null {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(packageRoot(import.meta.url), "package.json"), "utf8")) as {
      repository?: string | { url?: string };
    };
    const raw = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url;
    if (!raw) return null;
    const cleaned = raw
      .replace(/^git\+/, "")
      .replace(/^git:\/\//, "https://")
      .replace(/^ssh:\/\//, "https://")
      .replace(/\.git$/, "")
      .replace(/\/$/, "");
    const m = cleaned.match(/github\.com[/:]([^/]+)\/([^/]+)$/);
    return m ? `${m[1]}/${m[2]}` : /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(cleaned) ? cleaned : null;
  } catch {
    return null;
  }
}

/**
 * Pick the release archive + SHA256SUMS for a platform target
 * (e.g. windows-x64) from a GitHub "latest release" payload.
 * Throws (listing what exists) when an update is available but no
 * verifiable asset set is present — self-update never downloads
 * an unverified archive.
 */
export function planSelfUpdate(input: {
  currentVersion: string;
  latestTag: string;
  assets: ReleaseAsset[];
  target: string;
}): SelfUpdatePlan {
  const latestTag = input.latestTag;
  const latestVersion = latestTag.replace(/^v/, "");
  const upToDate = compareVersions(latestVersion, input.currentVersion) <= 0;
  const assetNames = input.assets.map((a) => a.name);
  const plan: SelfUpdatePlan = {
    currentVersion: input.currentVersion,
    latestVersion,
    latestTag,
    upToDate,
    target: input.target,
    assetNames,
  };
  if (upToDate) return plan;
  const exact = `tutrex-${latestVersion}-${input.target}.`;
  plan.archive =
    input.assets.find((a) => a.name.startsWith(exact) && /\.(zip|tar\.gz|tar\.xz|tgz)$/.test(a.name)) ??
    input.assets.find((a) => a.name.includes(`-${input.target}.`) && /\.(zip|tar\.gz|tar\.xz|tgz)$/.test(a.name));
  plan.checksums = input.assets.find((a) => a.name === "SHA256SUMS" || a.name.startsWith("SHA256SUMS"));
  if (!plan.archive || !plan.checksums) {
    throw new TutrexError(
      `latest release ${latestTag} has no verifiable asset for target "${input.target}" (needs the tutrex-${latestVersion}-${input.target} archive${plan.archive ? "" : " — missing"} and a SHA256SUMS asset${plan.checksums ? "" : " — missing"}). Available assets: ${assetNames.join(", ") || "(none)"}. Refusing to self-update from an unverified source.`,
      "E_VALIDATION",
    );
  }
  if (!plan.archive.browser_download_url || !plan.checksums.browser_download_url) {
    throw new TutrexError(`release assets for ${latestTag} have no download URLs; refusing to self-update`, "E_NETWORK");
  }
  return plan;
}

/** Download one release asset to a local file, streamed with a hard size bound. Caller verifies SHA-256 afterwards. */
export async function downloadReleaseFile(
  url: string,
  dest: string,
  opts: { maxBytes?: number; timeoutMs?: number } = {},
): Promise<{ dest: string; bytes: number }> {
  const maxBytes = opts.maxBytes ?? 512 * 1024 * 1024;
  const res = await fetch(url, {
    headers: { "User-Agent": "tutrex" },
    redirect: "follow",
    signal: AbortSignal.timeout(opts.timeoutMs ?? 120_000),
  });
  if (!res.ok) throw new TutrexError(`download failed: HTTP ${res.status} from ${url}`, "E_NETWORK");
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (res.body) {
    const reader = res.body.getReader();
    const chunks: Buffer[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch { /* ignore */ }
        throw new TutrexError(`download from ${url} exceeded the ${maxBytes}-byte safety bound; refusing to continue`, "E_NETWORK");
      }
      chunks.push(Buffer.from(value));
    }
    const buf = Buffer.concat(chunks);
    fs.writeFileSync(dest, buf);
    return { dest, bytes: buf.byteLength };
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.byteLength > maxBytes) {
    throw new TutrexError(`download from ${url} exceeded the ${maxBytes}-byte safety bound; refusing to continue`, "E_NETWORK");
  }
  fs.writeFileSync(dest, buf);
  return { dest, bytes: buf.byteLength };
}

// ---------------------------------------------------------------------------
// Startup update notice: checked at most once per interval, silent offline.
// ---------------------------------------------------------------------------

export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

export interface UpdateNoticeCache {
  schemaVersion: 1;
  repo: string;
  checkedAt: string;
  latestVersion: string;
  status: "ok" | "unreachable";
}

export interface UpdateNotice {
  currentVersion: string;
  latestVersion: string;
  repo: string;
  checkedAt: string;
  cached: boolean;
}

export function updateCheckCachePath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(userDataRoot(env), "update-check.json");
}

export function readUpdateNoticeCache(cachePath: string): UpdateNoticeCache | null {
  try {
    const raw = JSON.parse(fs.readFileSync(cachePath, "utf8")) as Partial<UpdateNoticeCache>;
    if (raw.schemaVersion !== 1 || typeof raw.repo !== "string" || typeof raw.checkedAt !== "string" || typeof raw.latestVersion !== "string") return null;
    if (Number.isNaN(Date.parse(raw.checkedAt))) return null;
    return { schemaVersion: 1, repo: raw.repo, checkedAt: raw.checkedAt, latestVersion: raw.latestVersion, status: raw.status === "unreachable" ? "unreachable" : "ok" };
  } catch {
    return null;
  }
}

export function writeUpdateNoticeCache(cachePath: string, cache: UpdateNoticeCache): void {
  try {
    atomicWriteFile(cachePath, JSON.stringify(cache, null, 2) + "\n");
  } catch { /* cache is best-effort; a read-only home must never break commands */ }
}

export function formatUpdateNotice(notice: UpdateNotice): string {
  return `Update available: TUTREX v${notice.latestVersion} is out (you have v${notice.currentVersion}). Run \`tutrex --update\` to upgrade. (checked ${notice.checkedAt}${notice.cached ? ", cached" : ""})`;
}

/**
 * Decide whether to warn about a newer release. Fresh cache (< interval)
 * is used without network. A stale/missing cache triggers one short
 * fetch; failures write a negative cache entry so offline runs do not
 * retry (or warn) on every invocation, and fall back to any stale
 * known-newer version. Returns null when there is nothing to announce.
 * Never throws for network/cache problems.
 */
export async function maybeUpdateNotice(opts: {
  repo?: string;
  currentVersion?: string;
  cachePath?: string;
  now?: number;
  intervalMs?: number;
  timeoutMs?: number;
  fetchLatest?: (repo: string, timeoutMs?: number) => Promise<Record<string, unknown>>;
}): Promise<UpdateNotice | null> {
  const repo = opts.repo ?? process.env.TUTREX_REPO ?? repositorySlugFromPackageJson();
  if (!repo) return null;
  const current = opts.currentVersion ?? tutrexVersion();
  const now = opts.now ?? Date.now();
  const interval = opts.intervalMs ?? UPDATE_CHECK_INTERVAL_MS;
  const cachePath = opts.cachePath ?? updateCheckCachePath();
  const cache = readUpdateNoticeCache(cachePath);
  const fresh = cache !== null && cache.repo === repo && now - Date.parse(cache.checkedAt) < interval;
  const noticeFor = (latestVersion: string, checkedAt: string, cached: boolean): UpdateNotice | null =>
    compareVersions(latestVersion, current) > 0 ? { currentVersion: current, latestVersion, repo, checkedAt, cached } : null;
  if (fresh && cache) return noticeFor(cache.latestVersion, cache.checkedAt, true);
  const fetchLatest = opts.fetchLatest ?? ((r: string, t?: number) => checkLatestRelease(r, undefined, t));
  try {
    const latest = await fetchLatest(repo, opts.timeoutMs ?? 2500);
    const tag = String(latest.tag_name ?? "").replace(/^v/, "");
    if (!tag) throw new TutrexError("latest release payload has no tag_name", "E_NETWORK");
    const checkedAt = new Date(now).toISOString();
    writeUpdateNoticeCache(cachePath, { schemaVersion: 1, repo, checkedAt, latestVersion: tag, status: "ok" });
    return noticeFor(tag, checkedAt, false);
  } catch {
    // Offline/timeout/bad payload: remember the attempt (throttles retries
    // for a full interval) and fall back to stale knowledge, if any.
    const fallbackVersion = cache && cache.repo === repo ? cache.latestVersion : current;
    writeUpdateNoticeCache(cachePath, {
      schemaVersion: 1, repo, checkedAt: new Date(now).toISOString(), latestVersion: fallbackVersion, status: "unreachable",
    });
    return cache && cache.repo === repo ? noticeFor(cache.latestVersion, cache.checkedAt, true) : null;
  }
}
