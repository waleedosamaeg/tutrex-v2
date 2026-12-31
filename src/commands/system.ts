import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { TutrexError, EXIT } from "../errors.js";
import { opt, has, print, confirmAction, type CmdCtx } from "./common.js";
import { tutrexVersion, runtimePin, OPENCODE_DOCS_URL } from "../version.js";
import { detectPlatform, releaseTarget } from "../platform.js";
import { templatesDir, installRoot } from "../paths.js";
import { runEval } from "../eval.js";
import {
  installFromStaged, rollbackInstall, uninstallInstall, extractArchive,
  findStagedRoot, verifyArchiveChecksum, readInstallationRecord, checkLatestRelease,
  planUserPathChange, planSelfUpdate, downloadReleaseFile, repositorySlugFromPackageJson,
  maybeUpdateNotice, formatUpdateNotice, updateCheckCachePath, readUpdateNoticeCache, writeUpdateNoticeCache,
} from "../install.js";
import { sha256File } from "../atomic.js";

export function cmdVersion(ctx: CmdCtx): void {
  const pin = runtimePin();
  if (ctx.json) {
    print(ctx, "", { tutrex: tutrexVersion(), node: process.versions.node, bundledPin: pin.bundledNodeVersion, channel: pin.bundledNodeChannel });
    return;
  }
  console.log(`tutrex ${tutrexVersion()}`);
  if (has(ctx, "verbose")) {
    console.log(`node ${process.versions.node} (bundled release pin ${pin.bundledNodeVersion} ${pin.bundledNodeChannel}; development minimum ${pin.minimumDevelopmentNode})`);
    const rec = readInstallationRecord(installRoot());
    console.log(rec ? `installed at ${rec.installRoot} (current ${rec.currentVersion}, runtime ${rec.runtimeVersion})` : "running from a source checkout or archive (not a per-user installation)");
  }
}

export function cmdEvalRun(ctx: CmdCtx): void {
  const skillsDir = path.join(templatesDir(), ".opencode", "skills");
  const report = runEval(skillsDir);
  const out = opt(ctx, "out");
  if (out) fs.writeFileSync(out, JSON.stringify(report, null, 2) + "\n");
  if (ctx.json) { print(ctx, "", report); return; }
  console.log(`Agent evaluation: ${report.passed} passed, ${report.failed} failed`);
  for (const r of report.results) console.log(`- ${r.passed ? "[ok]" : "[FAIL]"} ${r.name} — ${r.detail}`);
  if (report.failed) process.exitCode = 1;
}

export function cmdOpenCodeCheck(ctx: CmdCtx): void {
  const info = detectPlatform({ checkOpenCode: true });
  if (ctx.json) { print(ctx, "", info.opencode); return; }
  if (info.opencode.found) {
    console.log(`OpenCode found: ${info.opencode.path}${info.opencode.version ? ` (version ${info.opencode.version})` : " (version unknown)"}\nGenerated TUTREX workspaces target the current OpenCode V2 configuration schema (verified against ${OPENCODE_DOCS_URL}).`);
  } else {
    console.log(`OpenCode is not installed. TUTREX itself is fully installable without it.\nInstall OpenCode from the official documentation: ${OPENCODE_DOCS_URL}\nTUTREX will not install OpenCode or modify your OpenCode configuration without your explicit, separate approval.`);
  }
}

export function cmdOpenCodeGuide(ctx: CmdCtx): void {
  console.log([
    "OpenCode installation (separate, approval-gated operation):",
    "",
    `1. Open the official documentation: ${OPENCODE_DOCS_URL}`,
    "2. Follow the installation instructions for your OS/architecture (on Windows prefer the .cmd/conventional installers; if PowerShell blocks .ps1 shims, use the documented alternatives — never weaken your global execution policy silently).",
    "3. Verify with: opencode --version",
    "4. Re-run: tutrex doctor",
    "",
    "TUTREX never modifies existing OpenCode user configuration unexpectedly. Project workspaces only add project-local opencode.jsonc and .opencode/ content.",
  ].join("\n"));
}

function defaultUpdateRepo(ctx: CmdCtx): string {
  const repo = opt(ctx, "repo") ?? process.env.TUTREX_REPO ?? repositorySlugFromPackageJson() ?? "";
  if (!repo) throw new TutrexError("no updates repository known: pass --repo <owner/repo> (or set TUTREX_REPO). TUTREX does not guess your fork/forge.", "E_USAGE", EXIT.USAGE);
  return repo;
}

function removeTreeBestEffort(dir: string): void {
  for (let attempt = 0; attempt < 4; attempt++) {
    try { fs.rmSync(dir, { recursive: true, force: true }); return; } catch {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
    }
  }
}

/**
 * Self-update to the latest GitHub release for this platform:
 * check → details → approval → download archive + SHA256SUMS →
 * SHA-256 verify → extract → staged install (bundled-runtime smoke
 * test inside installFromStaged; previous version preserved).
 * Nothing is installed from an unverified archive.
 */
const UPDATE_NOTICE_SKIP_COMMANDS = new Set(["update", "version", "uninstall", "selfinstall", "self-install", "install", "doctor"]);

/**
 * Startup update notice (called by cli.ts before normal commands):
 * silently checks at most once per day when this is a per-user
 * installation (or a cache already exists / TUTREX_UPDATE_CHECK_FORCE=1),
 * and prints one line to STDERR when a newer release is known — stdout
 * (incl. --json) is never touched. Offline, opted out
 * (TUTREX_NO_UPDATE_CHECK=1 / --no-update-check), or any failure:
 * completely silent and never blocks or breaks the actual command.
 */
export async function maybeAnnounceUpdate(ctx: CmdCtx, commandKey: string): Promise<void> {
  try {
    if (UPDATE_NOTICE_SKIP_COMMANDS.has(commandKey)) return;
    if (process.env.TUTREX_NO_UPDATE_CHECK === "1" || has(ctx, "no-update-check")) return;
    const cachePath = updateCheckCachePath();
    const forced = process.env.TUTREX_UPDATE_CHECK_FORCE === "1";
    if (!forced && !fs.existsSync(cachePath) && !readInstallationRecord()) return;
    const notice = await maybeUpdateNotice({ cachePath });
    if (notice) console.error(formatUpdateNotice(notice));
  } catch { /* the notice must never break the requested command */ }
}

export async function cmdSelfUpdate(ctx: CmdCtx): Promise<void> {
  const repo = defaultUpdateRepo(ctx);
  const platform = detectPlatform({ checkOpenCode: false });
  const target = platform.releaseTarget;
  const current = tutrexVersion();
  const latest = await checkLatestRelease(repo);
  // Refresh the startup-notice cache from this explicit check.
  writeUpdateNoticeCache(updateCheckCachePath(), {
    schemaVersion: 1, repo, checkedAt: new Date().toISOString(),
    latestVersion: String(latest.tag_name ?? "").replace(/^v/, "") || current, status: "ok",
  });
  const tag = String(latest.tag_name ?? "(unknown)");
  const assets = (latest.assets as Array<Record<string, unknown>>) ?? [];
  const plan = planSelfUpdate({ currentVersion: current, latestTag: tag, assets: assets as never, target });
  const checkOnly = has(ctx, "check") || has(ctx, "check-only") || (ctx.args[0] === "check");
  const notes = String(latest.body ?? "").trim();
  const data = {
    repo,
    target,
    current,
    latestTag: tag,
    latestVersion: plan.latestVersion,
    upToDate: plan.upToDate,
    releaseName: String(latest.name ?? tag),
    asset: plan.archive ? { name: plan.archive.name, size: plan.archive.size ?? null } : null,
    checksumsAsset: plan.checksums?.name ?? null,
    assets: assets.map((a) => String(a.name)),
    installRoot: installRoot(),
    installed: false as boolean,
  };
  const printDetails = () => {
    console.log(`TUTREX self-update check (repo ${repo}, target ${target}):`);
    console.log(`- Current version: ${current}`);
    console.log(`- Latest release: ${tag}${latest.name ? ` (${String(latest.name)})` : ""}`);
    console.log(plan.upToDate
      ? `- Status: up to date — nothing to download.`
      : `- Status: update available — asset: ${plan.archive?.name} (${plan.archive?.size ? `${(plan.archive.size / 1024 / 1024).toFixed(1)} MB` : "size unknown"}) + SHA256SUMS`);
    if (notes) console.log(`\nRelease notes:\n${notes.slice(0, 2000)}`);
  };
  if (plan.upToDate) {
    if (ctx.json) print(ctx, "", data);
    else { printDetails(); console.log(`\nYou are already on the latest version. Install root: ${installRoot()}`); }
    return;
  }
  if (checkOnly) {
    if (ctx.json) print(ctx, "", data);
    else { printDetails(); console.log(`\nCheck only — nothing downloaded or installed. To update: tutrex --update (add --approve to skip the confirmation prompt).`); }
    return;
  }
  const archive = plan.archive as NonNullable<typeof plan.archive>;
  const checksums = plan.checksums as NonNullable<typeof plan.checksums>;
  if (!ctx.json) {
    printDetails();
    console.log(`\nInstall root: ${installRoot()} (previous version preserved; roll back any time with \`tutrex update --rollback\`).`);
  }
  const approved = await confirmAction(ctx, `Download ${archive.name} + SHA256SUMS, verify SHA-256, and update TUTREX ${current} -> ${plan.latestVersion}?`);
  if (!approved) throw new TutrexError("self-update declined; current installation untouched", "E_APPROVAL_REQUIRED", EXIT.APPROVAL_REQUIRED);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tutrex-self-update-"));
  try {
    const archivePath = path.join(tmp, archive.name);
    const sumsPath = path.join(tmp, "SHA256SUMS");
    await downloadReleaseFile(String(archive.browser_download_url), archivePath);
    await downloadReleaseFile(String(checksums.browser_download_url), sumsPath);
    try {
      verifyArchiveChecksum(archivePath, sumsPath);
    } catch (e) {
      throw new TutrexError(`${(e as Error).message} Refusing to install an unverified download; current installation untouched.`, "E_CHECKSUM");
    }
    extractArchive(archivePath, tmp);
    const staged = findStagedRoot(tmp);
    const rec = installFromStaged(staged, { channel: "self-update" });
    data.installed = true;
    if (ctx.json) {
      print(ctx, "", { ...data, installedVersion: rec.currentVersion, previousVersion: rec.previousVersion, runtimeVersion: rec.runtimeVersion });
    } else {
      console.log(`\nTUTREX updated: ${current} -> ${rec.currentVersion} (bundled runtime ${rec.runtimeVersion}).`);
      console.log(`- Install root: ${rec.installRoot}`);
      console.log(`- Previous version preserved: ${rec.previousVersion ?? "(none)"} — roll back with: tutrex update --rollback`);
      console.log(`- PATH was not modified; the launcher is ${path.join(rec.installRoot, "bin")}.`);
      console.log(`- Existing projects: re-run \`tutrex init <project>\` inside each project to receive the new templates/skills.`);
      console.log(`- Verify anytime with: tutrex doctor`);
    }
  } finally {
    removeTreeBestEffort(tmp);
  }
}

export async function cmdUpdate(ctx: CmdCtx): Promise<void> {
  const sub = ctx.args[0];
  if (sub === "rollback" || has(ctx, "rollback")) {
    const rec = rollbackInstall();
    console.log(`Rolled back to TUTREX ${rec.currentVersion} (previous ${rec.previousVersion}). Projects and global Skills are unaffected.`);
    return;
  }
  if (sub === "check" || has(ctx, "check") || has(ctx, "check-only")) {
    await cmdSelfUpdate(ctx);
    return;
  }
  if (!sub || sub === "latest" || sub === "self") {
    await cmdSelfUpdate(ctx);
    return;
  }
  if (sub === "apply" || has(ctx, "apply") || opt(ctx, "from-file")) {
    const file = opt(ctx, "from-file") ?? ctx.args[1];
    if (!file) throw new TutrexError("update apply requires --from-file <release archive>", "E_USAGE", EXIT.USAGE);
    const archive = path.resolve(file);
    if (!fs.existsSync(archive)) throw new TutrexError(`archive not found: ${archive}`, "E_NOT_FOUND");
    if (!has(ctx, "allow-unverified")) {
      try {
        verifyArchiveChecksum(archive, opt(ctx, "checksums"));
      } catch (e) {
        throw new TutrexError(`${(e as Error).message} Refusing to update from an unverified archive (pass --allow-unverified --approve only if you consciously accept that risk).`, "E_CHECKSUM");
      }
    } else if (!has(ctx, "approve")) {
      throw new TutrexError("--allow-unverified requires explicit --approve", "E_APPROVAL_REQUIRED", EXIT.APPROVAL_REQUIRED);
    }
    const approved = await confirmAction(ctx, `Update TUTREX from ${path.basename(archive)} (previous version is preserved for rollback)?`);
    if (!approved) throw new TutrexError("update declined; current installation untouched", "E_APPROVAL_REQUIRED", EXIT.APPROVAL_REQUIRED);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tutrex-update-"));
    try {
      extractArchive(archive, tmp);
      const staged = findStagedRoot(tmp);
      const rec = installFromStaged(staged, { channel: "update" });
      console.log(`TUTREX updated to ${rec.currentVersion} (runtime ${rec.runtimeVersion}). Previous version ${rec.previousVersion ?? "(none)"} preserved — roll back with \`tutrex update --rollback\`.`);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
    return;
  }
  throw new TutrexError("usage: tutrex --update | tutrex update [--check] [--approve] [--repo owner/repo] | tutrex update apply --from-file <archive> [--approve] | tutrex update --rollback", "E_USAGE", EXIT.USAGE);
}

export function cmdInstallInfo(ctx: CmdCtx): void {
  const rec = readInstallationRecord(installRoot());
  if (ctx.json) { print(ctx, "", rec); return; }
  if (!rec) console.log("No per-user installation record found. You may be running from a source checkout or a release archive directly (both supported). Install per-user with the release archive's install.cmd/install.sh.");
  else console.log(`TUTREX ${rec.currentVersion} installed at ${rec.installRoot}\nRuntime: Node ${rec.runtimeVersion} (${rec.channel})\nPrevious version: ${rec.previousVersion ?? "(none)"}\nInstalled: ${rec.installedAt}`);
}

export async function cmdSelfInstall(ctx: CmdCtx): Promise<void> {
  const source = opt(ctx, "source") ?? ctx.args[0];
  if (!source) throw new TutrexError("self-install requires --source <staged release dir>", "E_USAGE", EXIT.USAGE);
  const staged = findStagedRoot(path.resolve(source));
  const rec = installFromStaged(staged, { channel: "self-install" });
  console.log(`TUTREX ${rec.currentVersion} installed per-user at ${rec.installRoot}.`);
  if (has(ctx, "modify-path")) {
    if (!has(ctx, "approve")) throw new TutrexError("--modify-path requires explicit --approve", "E_APPROVAL_REQUIRED", EXIT.APPROVAL_REQUIRED);
    const binDir = path.join(rec.installRoot, "bin");
    const r = planUserPathChange({ binDir, approve: true });
    console.log(r.modified ? `User PATH updated (${r.description})` : r.description);
  } else {
    const binDir = path.join(rec.installRoot, "bin");
    const target = releaseTarget(detectPlatform({ checkOpenCode: false }).os, detectPlatform({ checkOpenCode: false }).arch);
    void target;
    console.log(`PATH was NOT modified. Add this directory to your user PATH when ready:\n  ${binDir}\nOr re-run with --modify-path --approve.`);
  }
}

export function cmdUninstall(ctx: CmdCtx): void {
  const result = uninstallInstall({ approve: has(ctx, "approve") || has(ctx, "yes") });
  console.log(`Removed TUTREX installation files:\n${result.removed.map((p) => `- ${p}`).join("\n") || "- (nothing)"}\nProjects, the global Skills library, and your OpenCode configuration were preserved.`);
}

export { sha256File };
