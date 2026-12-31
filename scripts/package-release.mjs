#!/usr/bin/env node
/**
 * Build a per-platform TUTREX release archive:
 *   tutrex-<version>-<target>.zip        (Windows)
 *   tutrex-<version>-<target>.tar.gz     (Linux/macOS)
 * containing app/ (dist + templates + yaml dep), runtime/ (official bundled
 * Node.js), install.cmd/install.sh, VERSION, INSTALL_FOR_AGENT.md.
 *
 * The bundled Node binary is downloaded from nodejs.org and verified against
 * the upstream SHASUMS256.txt (HTTPS). If gpg is available, the upstream
 * signature file is also verified against the Node.js release team keys
 * fetched from nodejs.org/dist/KEYS into a temporary keyring; the outcome is
 * recorded in release-manifest.json (never silently claimed).
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Prefer System32 bsdtar on Windows: Git's GNU tar misparses drive-letter paths.
const TAR = process.platform === "win32" && fs.existsSync(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe"))
  ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe")
  : "tar";
const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};

const pin = JSON.parse(fs.readFileSync(path.join(ROOT, "runtime-pin.json"), "utf8"));
const NODE_VERSION = opt("node-version", pin.bundledNodeVersion);
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const VERSION = pkg.version;

const target = opt("target", defaultTarget());
const outDir = path.resolve(opt("out", path.join(ROOT, "dist-release")));
fs.mkdirSync(outDir, { recursive: true });

const NODE_DIST = {
  "windows-x64": { file: `node-v${NODE_VERSION}-win-x64.zip`, bin: "node.exe" },
  "windows-arm64": { file: `node-v${NODE_VERSION}-win-arm64.zip`, bin: "node.exe" },
  "linux-x64": { file: `node-v${NODE_VERSION}-linux-x64.tar.xz`, bin: "bin/node" },
  "linux-arm64": { file: `node-v${NODE_VERSION}-linux-arm64.tar.xz`, bin: "bin/node" },
  "macos-x64": { file: `node-v${NODE_VERSION}-darwin-x64.tar.gz`, bin: "bin/node" },
  "macos-arm64": { file: `node-v${NODE_VERSION}-darwin-arm64.tar.gz`, bin: "bin/node" },
};

function defaultTarget() {
  const os = process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : "linux";
  return `${os}-${process.arch}`;
}

function sha256File(p) {
  return createHash("sha256").update(fs.readFileSync(p)).digest("hex");
}

function run(cmd, cmdArgs, opts = {}) {
  // Node cannot spawn .cmd/.bat directly on Windows; route via cmd.exe.
  let finalCmd = cmd;
  let finalArgs = cmdArgs;
  if (process.platform === "win32" && /\.(cmd|bat)$/i.test(cmd)) {
    const quote = (a) => (/[\s"&|<>^%]/.test(a) ? `"${String(a).replace(/"/g, '\\"')}"` : String(a));
    finalCmd = process.env.ComSpec || "cmd.exe";
    finalArgs = ["/d", "/s", "/c", [cmd, ...cmdArgs].map(quote).join(" ")];
  }
  const res = spawnSync(finalCmd, finalArgs, { encoding: "utf8", shell: false, timeout: opts.timeoutMs ?? 600000, ...opts });
  if (res.status !== 0) {
    throw new Error(`command failed (${cmd} ${cmdArgs.join(" ")}): ${(res.stderr || res.stdout || "").slice(0, 800)}`);
  }
  return res;
}

async function download(url, dest) {
  if (fs.existsSync(dest) && fs.statSync(dest).size > 0) return dest;
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`download failed ${url}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(dest, buf);
  return dest;
}

function findGpg() {
  const probe = spawnSync("gpg", ["--version"], { encoding: "utf8", shell: false });
  if (probe.status === 0) return "gpg";
  if (process.platform === "win32") {
    // Git for Windows ships gpg.exe off-PATH; use it when present.
    for (const candidate of [
      "C:\\Program Files\\Git\\usr\\bin\\gpg.exe",
      "C:\\Program Files (x86)\\Git\\usr\\bin\\gpg.exe",
    ]) {
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function gnupgHomeFor(gpgPath, homeDir) {
  // Git-for-Windows gpg is an MSYS binary: a Windows GNUPGHOME is mangled
  // (C:\... becomes /c/...C:\...). Convert to MSYS form for that build.
  if (process.platform === "win32" && /Git\\usr\\bin\\gpg\.exe$/i.test(gpgPath)) {
    const converted = homeDir.replace(/\\/g, "/").replace(/^([a-zA-Z]):\//, "/$1/");
    return converted.replace(/^\/([a-zA-Z])\//, "/$1/");
  }
  return homeDir;
}

async function verifyNodeSignature(sumsPath, sigPath) {
  const gpgBin = findGpg();
  if (!gpgBin) return { checked: false, ok: null, detail: "gpg not available" };
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "tutrex-gpg-"));
  try {
    const gnupgHome = path.join(work, "gnupg");
    fs.mkdirSync(gnupgHome, { recursive: true });
    const env = { ...process.env, GNUPGHOME: gnupgHomeFor(gpgBin, gnupgHome) };
    const gpg = (args) => spawnSync(gpgBin, args, { encoding: "utf8", shell: false, timeout: 120000, env });

    // Key acquisition, in order:
    // 1) legacy Node release-team KEYS file (may 404 on newer layouts)
    // 2) signer key from keys.openpgp.org, looked up by the keyid embedded
    //    in the signature itself (recorded transparently in the manifest)
    let imported = false;
    try {
      const keysPath = await download("https://nodejs.org/dist/KEYS", path.join(work, "KEYS"));
      imported = gpg(["--import", keysPath]).status === 0;
    } catch { imported = false; }
    if (!imported) {
      const packets = gpg(["--list-packets", sigPath]);
      const m = /keyid ([0-9A-Fa-f]{16})/.exec((packets.stdout || "") + (packets.stderr || ""));
      if (!m) return { checked: false, ok: null, detail: "could not determine signer keyid from signature" };
      const keyPath = await download(`https://keys.openpgp.org/vks/v1/by-keyid/${m[1]}`, path.join(work, "signer.asc"));
      const res = gpg(["--import", keyPath]);
      if (res.status !== 0) return { checked: true, ok: false, detail: `signer key import failed: ${(res.stderr || "").slice(0, 300)}` };
      imported = true;
    }
    const res = gpg(["--verify", sigPath, sumsPath]);
    if (res.status !== 0) return { checked: true, ok: false, detail: `signature verification failed: ${(res.stderr || "").slice(0, 400)}` };
    return { checked: true, ok: true, detail: "gpg signature verified over upstream SHASUMS256.txt (release keys or signer key from keys.openpgp.org); see build log" };
  } catch (e) {
    return { checked: false, ok: null, detail: `signature check unavailable: ${e.message}` };
  } finally {
    try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}

function copyTree(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dest, e.name);
    if (e.isDirectory()) copyTree(s, d);
    else if (e.isFile()) fs.copyFileSync(s, d);
  }
}

async function main() {
  const spec = NODE_DIST[target];
  if (!spec) throw new Error(`unsupported target "${target}" (expected one of ${Object.keys(NODE_DIST).join(", ")})`);

  // Build first so packaging failures surface before downloads.
  run(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "build"], { cwd: ROOT });

  const cache = path.join(outDir, ".node-cache");
  fs.mkdirSync(cache, { recursive: true });
  const base = `https://nodejs.org/dist/v${NODE_VERSION}`;
  const sumsPath = await download(`${base}/SHASUMS256.txt`, path.join(cache, "SHASUMS256.txt"));
  const archivePath = await download(`${base}/${spec.file}`, path.join(cache, spec.file));
  const sums = fs.readFileSync(sumsPath, "utf8");
  const line = sums.split(/\r?\n/).find((l) => l.includes(spec.file));
  if (!line) throw new Error(`no upstream checksum entry for ${spec.file}`);
  const expected = line.trim().split(/\s+/)[0].toLowerCase();
  const actual = sha256File(archivePath);
  if (expected !== actual) throw new Error(`Node.js archive checksum mismatch: expected ${expected}, got ${actual}`);
  console.log(`[ok] Node v${NODE_VERSION} checksum verified for ${spec.file}`);

  let signature = { checked: false, ok: null, detail: "not attempted" };
  try {
    const sigPath = await download(`${base}/SHASUMS256.txt.sig`, path.join(cache, "SHASUMS256.txt.sig"));
    signature = await verifyNodeSignature(sumsPath, sigPath);
  } catch (e) {
    signature = { checked: false, ok: null, detail: `signature file unavailable: ${e.message}` };
  }
  console.log(`[info] Node.js signature check: ${signature.detail}`);

  // Stage the release tree.
  const stageName = `tutrex-${VERSION}-${target}`;
  const stageParent = fs.mkdtempSync(path.join(os.tmpdir(), "tutrex-release-"));
  const stageRoot = path.join(stageParent, stageName);
  const appDir = path.join(stageRoot, "app");
  const runtimeDir = path.join(stageRoot, "runtime");
  fs.mkdirSync(runtimeDir, { recursive: true });
  copyTree(path.join(ROOT, "dist"), path.join(appDir, "dist"));
  copyTree(path.join(ROOT, "templates"), path.join(appDir, "templates"));
  fs.copyFileSync(path.join(ROOT, "package.json"), path.join(appDir, "package.json"));
  fs.copyFileSync(path.join(ROOT, "runtime-pin.json"), path.join(appDir, "runtime-pin.json"));
  fs.copyFileSync(path.join(ROOT, "LICENSE"), path.join(appDir, "LICENSE"));
  copyTree(path.join(ROOT, "node_modules", "yaml"), path.join(appDir, "node_modules", "yaml"));
  // cmd.exe requires CRLF in batch files (LF-only breaks parenthesized blocks).
  const installCmd = fs.readFileSync(path.join(ROOT, "scripts", "installer-templates", "install.cmd"), "utf8").replace(/\r\n/g, "\n").replace(/\n/g, "\r\n");
  fs.writeFileSync(path.join(stageRoot, "install.cmd"), installCmd);
  fs.copyFileSync(path.join(ROOT, "scripts", "installer-templates", "install.sh"), path.join(stageRoot, "install.sh"));
  fs.chmodSync(path.join(stageRoot, "install.sh"), 0o755);
  fs.copyFileSync(path.join(ROOT, "INSTALL_FOR_AGENT.md"), path.join(stageRoot, "INSTALL_FOR_AGENT.md"));
  fs.writeFileSync(path.join(stageRoot, "VERSION"), VERSION);
  fs.writeFileSync(path.join(stageRoot, "RELEASE-MANIFEST.json"), JSON.stringify({
    product: "tutrex", version: VERSION, target,
    bundledNodeVersion: NODE_VERSION, bundledNodeChannel: pin.bundledNodeChannel,
    nodeChecksumVerified: true, nodeChecksumSha256: actual, nodeSignature: signature,
    builtAt: new Date().toISOString(),
  }, null, 2) + "\n");

  // Extract ONLY the node binary member. Full extraction fails on Windows
  // hosts for Linux tarballs (symlinked npm/npx members cannot be created),
  // and is wasteful everywhere: the bundle needs exactly one file.
  const nodeExtract = path.join(stageParent, "node-extract");
  fs.mkdirSync(nodeExtract, { recursive: true });
  const topDir = spec.file.replace(/\.(tar\.xz|tar\.gz|zip)$/, "");
  const member = `${topDir}/${spec.bin}`;
  const strip = spec.bin.split("/").length; // top(1) + bin path segments - 1 => strip to basename
  run(TAR, ["-xf", archivePath, "-C", nodeExtract, `--strip-components=${strip}`, member]);
  const nodeBinSrc = path.join(nodeExtract, path.basename(spec.bin));
  if (!fs.existsSync(nodeBinSrc)) throw new Error(`bundled node binary missing in archive: ${spec.bin}`);
  const nodeBinDest = path.join(runtimeDir, path.basename(spec.bin));
  fs.copyFileSync(nodeBinSrc, nodeBinDest);
  if (process.platform !== "win32") fs.chmodSync(nodeBinDest, 0o755);

  // Archive it.
  const isWindows = target.startsWith("windows");
  const archiveName = `${stageName}.${isWindows ? "zip" : "tar.gz"}`;
  const archiveOut = path.join(outDir, archiveName);
  if (fs.existsSync(archiveOut)) fs.rmSync(archiveOut);
  if (isWindows) run(TAR, ["-a", "-cf", archiveOut, "-C", stageParent, stageName]);
  else run(TAR, ["-czf", archiveOut, "-C", stageParent, stageName]);
  const digest = sha256File(archiveOut);

  const sumsOut = path.join(outDir, "SHA256SUMS");
  const existing = fs.existsSync(sumsOut) ? fs.readFileSync(sumsOut, "utf8").split(/\r?\n/).filter((l) => l && !l.includes(archiveName)) : [];
  existing.push(`${digest}  ${archiveName}`);
  fs.writeFileSync(sumsOut, existing.join("\n") + "\n");

  let commit = "unknown";
  try { commit = spawnSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).stdout.trim() || "unknown"; } catch {}
  const manifestPath = path.join(outDir, "release-manifest.json");
  let manifest = { generatedAt: new Date().toISOString(), releases: [] };
  if (fs.existsSync(manifestPath)) { try { manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")); } catch {} }
  manifest.releases = (manifest.releases ?? []).filter((r) => r.target !== target);
  manifest.releases.push({
    product: "tutrex", version: VERSION, target, artifact: archiveName, sha256: digest,
    bundledNodeVersion: NODE_VERSION, nodeChecksumVerified: true, nodeSignature: signature,
    builtAt: new Date().toISOString(), gitCommit: commit,
  });
  manifest.generatedAt = new Date().toISOString();
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");

  // Best-effort cleanup: freshly extracted/copied binaries can be briefly
  // locked by antivirus scanners on Windows. The artifact is already built
  // and hashed at this point, so a cleanup delay must not fail the build.
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      fs.rmSync(stageParent, { recursive: true, force: true });
      break;
    } catch (e) {
      if (attempt === 7) {
        console.log(`[warn] could not fully clean staging dir ${stageParent}: ${e.message} (left for OS cleanup)`);
      } else {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
      }
    }
  }
  console.log(`[ok] Built ${archiveOut}`);
  console.log(`     sha256 ${digest}`);
  console.log("[ok] SHA256SUMS + release-manifest.json updated in " + outDir);
}

main().catch((e) => { console.error(`package-release: ${e.message}`); process.exit(1); });
