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
  planUserPathChange,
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

export async function cmdUpdate(ctx: CmdCtx): Promise<void> {
  const sub = ctx.args[0];
  if (sub === "rollback" || has(ctx, "rollback")) {
    const rec = rollbackInstall();
    console.log(`Rolled back to TUTREX ${rec.currentVersion} (previous ${rec.previousVersion}). Projects and global Skills are unaffected.`);
    return;
  }
  if (sub === "check" || has(ctx, "check")) {
    const repo = opt(ctx, "repo") ?? process.env.TUTREX_REPO ?? "";
    if (!repo) throw new TutrexError("update check requires --repo <owner/repo> (or TUTREX_REPO). TUTREX does not guess your fork/forge.", "E_USAGE", EXIT.USAGE);
    const latest = await checkLatestRelease(repo);
    const tag = String(latest.tag_name ?? "(unknown)");
    const current = tutrexVersion();
    const data = { current, latestTag: tag, upToDate: tag.replace(/^v/, "") === current, assets: ((latest.assets as Array<Record<string, unknown>>) ?? []).map((a) => String(a.name)) };
    if (ctx.json) print(ctx, "", data);
    else console.log(`Current: ${current}\nLatest release: ${tag}\n${data.upToDate ? "You are up to date." : "An update appears available. Run `tutrex update apply --from-file <asset> --approve` after verifying its checksum."}`);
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
  throw new TutrexError("usage: tutrex update (check --repo owner/repo | apply --from-file <archive> [--approve] | --rollback)", "E_USAGE", EXIT.USAGE);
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
