import * as fs from "node:fs";
import * as path from "node:path";
import { TutrexError, EXIT, nowIso } from "../errors.js";
import { withProject, opt, has, pos, requireArg, print, confirmAction, type CmdCtx } from "./common.js";
import { openProject, exportProjectState } from "../state/project.js";
import {
  loadProjectTools, saveProjectTools, detectTool, runToolVerification,
  chooseInstallMethod, describeInstallPlan, checkedStatus, validateToolDefinition,
  resolveArgvTokens, serializeToolEntry,
  type ToolEntry, type ToolStatus,
} from "../tools/registry.js";
import { detectPlatform, findExecutable } from "../platform.js";
import { runCaptureSync } from "../run.js";
import { parseYaml } from "../yamlio.js";
import { asRecord, asArray } from "../errors.js";
import { redactSecrets } from "../redact.js";

function loadStatuses(p: ReturnType<typeof openProject>): Record<string, ToolStatus> {
  return p.store.getDoc<{ statuses?: Record<string, ToolStatus> }>("tools")?.statuses ?? {};
}

function saveStatus(p: ReturnType<typeof openProject>, id: string, status: ToolStatus): void {
  const statuses = loadStatuses(p);
  statuses[id] = status;
  p.store.putDoc("tools", { statuses, updatedAt: nowIso() });
}

function entriesWithStatus(p: ReturnType<typeof openProject>): ToolEntry[] {
  const { entries } = loadProjectTools(p.projectDir);
  const statuses = loadStatuses(p);
  return entries.map((e) => ({ ...e, status: statuses[e.id] ?? e.status }));
}

function findEntry(p: ReturnType<typeof openProject>, id: string): ToolEntry {
  const entry = entriesWithStatus(p).find((e) => e.id === id);
  if (!entry) throw new TutrexError(`unknown tool "${id}". See \`tutrex tools list\`.`, "E_NOT_FOUND");
  return entry;
}

const LOCATIONS = ["local", "wsl", "kali", "docker"];

function locationOpt(ctx: CmdCtx): string {
  const loc = (opt(ctx, "location") ?? "local").toLowerCase();
  if (!LOCATIONS.includes(loc)) throw new TutrexError(`--location must be one of ${LOCATIONS.join("|")}`, "E_USAGE", EXIT.USAGE);
  return loc;
}

export function cmdToolsList(ctx: CmdCtx): void {
  withProject((p) => {
    const kind = opt(ctx, "kind")?.toLowerCase();
    let entries = entriesWithStatus(p);
    if (kind) entries = entries.filter((e) => (e.kind ?? "executable") === kind);
    if (ctx.json) { print(ctx, "", entries.map((e) => serializeToolEntry(e))); return; }
    for (const e of entries) {
      const health = e.status.health ? `, ${e.status.health}${e.status.location ? `@${e.status.location}` : ""}` : "";
      console.log(`- ${e.id}: ${e.name} [${e.status.state}${e.status.version ? ` ${e.status.version}` : ""}${e.status.tutrexInstalled ? ", installed by TUTREX" : ""}${health}] (${e.kind ?? "executable"}, ${e.mode ?? "both"}${e.egressLevel ? `, egress ${e.egressLevel}` : ""})`);
    }
  }, { exportAfter: false });
}

export function cmdToolsCheck(ctx: CmdCtx): void {
  const onlyId = pos(ctx, 0);
  const kind = opt(ctx, "kind")?.toLowerCase();
  const location = locationOpt(ctx);
  withProject((p) => {
    let entries = entriesWithStatus(p);
    if (onlyId) entries = entries.filter((e) => e.id === onlyId);
    if (kind) entries = entries.filter((e) => (e.kind ?? "executable") === kind);
    if (!entries.length) throw new TutrexError(`unknown tool "${onlyId ?? kind ?? ""}"`, "E_NOT_FOUND");
    const results: Array<Record<string, unknown>> = [];
    for (const e of entries) {
      const { status, detection } = checkedStatus(e, e.status, process.env, location);
      saveStatus(p, e.id, status);
      results.push({
        id: e.id, kind: e.kind ?? "executable", mode: e.mode, egressLevel: e.egressLevel,
        state: status.state, health: status.health, location,
        version: status.version, path: status.path, found: detection.found,
        ...(detection.root ? { root: detection.root } : {}),
        ...(detection.envPresent !== undefined ? { envPresent: detection.envPresent } : {}),
        ...(detection.selfReportRequired ? { selfReportRequired: true } : {}),
        ...(status.lastError ? { detail: status.lastError } : {}),
      });
    }
    p.store.recordEvent("CheckpointCreated", { toolsChecked: results.map((r) => `${String(r.id)}:${String(r.state)}`).join(","), location });
    if (ctx.json) print(ctx, "", results);
    else for (const r of results) console.log(`- ${String(r.id)}: ${String(r.state)}${r.health ? ` (${String(r.health)}@${String(r.location)})` : ""}${r.version ? ` (${String(r.version)})` : ""}${r.path ? ` at ${String(r.path)}` : ""}${r.detail ? ` — ${String(r.detail)}` : ""}`);
  });
}

function executeArgv(argv: string[], ctx: CmdCtx): number {
  console.log(`Running (exact argv, no shell): ${argv.join(" ")}`);
  const exe = findExecutable(argv[0]) ?? argv[0];
  const res = runCaptureSync(exe, argv.slice(1), { inheritStdio: true, timeoutMs: 15 * 60000, env: process.env });
  void ctx;
  return res.code ?? 1;
}

export async function cmdToolsInstall(ctx: CmdCtx, mode: "install" | "update"): Promise<void> {
  const id = requireArg(ctx, 0, "tool id");
  const p = openProject(process.cwd());
  try {
    const entry = findEntry(p, id);
    const platform = detectPlatform({ checkOpenCode: false });
    const methodId = opt(ctx, "method");
    let method = entry.installMethods.find((m) => m.id === methodId) ?? chooseInstallMethod(entry, platform.os, platform.primaryPackageManager);
    if (!method) {
      throw new TutrexError(`tool "${id}" has no install method for ${platform.osLabel} (${platform.releaseTarget}). Official source: ${entry.releaseSource ?? entry.officialUrl}`, "E_VALIDATION");
    }
    const current = checkedStatus(entry, entry.status);
    if (mode === "install" && (current.status.state === "present" || current.status.state === "installed")) {
      console.log(`Tool "${id}" is already available (${current.status.version ?? "version unknown"} at ${current.status.path}). Nothing installed. Use \`tutrex tools verify ${id}\` to re-check.`);
      return;
    }
    if (mode === "update" && !entry.status.tutrexInstalled && !has(ctx, "force")) {
      throw new TutrexError(`refusing to update "${id}": it was not installed/registered by TUTREX. User-managed tools are never silently upgraded. Pass --force with --approve only if you intend this.`, "E_APPROVAL_REQUIRED", EXIT.APPROVAL_REQUIRED);
    }
    const plan = describeInstallPlan(entry, method);
    console.log(plan);
    if (method.type === "git-clone") {
      const dest = resolveArgvTokens(method.argv ?? []).at(-1);
      if (dest && fs.existsSync(dest)) {
        throw new TutrexError(`destination "${dest}" already exists. Shared-dataset updates are approval-gated and atomic replacement is a deferred Phase B step (docs/CAPABILITY_LAYER.md 11.11); remove the shared folder manually with approval first, or use the system package method.`, "E_CONFLICT", EXIT.CONFLICT);
      }
    }
    if (method.type === "guide" || method.type === "manual") {
      p.store.recordEvent("CheckpointCreated", { toolInstallGuided: id, method: method.id });
      console.log("\nThis method is guidance-only (no command will be executed by TUTREX). Follow the official instructions, then run `tutrex tools check " + id + "`.");
      exportProjectState(p);
      return;
    }
    if (has(ctx, "sudo") || has(ctx, "allow-sudo")) method = { ...method, argv: ["sudo", ...(method.argv ?? [])] };
    else if (method.requiresPrivilege && platform.os !== "windows" && (process.getuid?.() ?? 1) !== 0) {
      console.log(`\nThis installation requires elevated privileges. TUTREX will not silently sudo. Re-run in a terminal where you approve elevation, adding --sudo --approve, or run this exact command yourself:\n  ${method.argv?.join(" ")}`);
      process.exitCode = EXIT.APPROVAL_REQUIRED;
      throw new TutrexError("approval/elevation required -- recording pending state only", "E_APPROVAL_REQUIRED", EXIT.APPROVAL_REQUIRED);
    }
    const approved = await confirmAction(ctx, `Install/update tool "${id}" using method ${method.id}?`);
    if (!approved) {
      p.store.recordEvent("CheckpointCreated", { toolInstallDeclined: id, method: method.id });
      exportProjectState(p);
      throw new TutrexError(`installation of "${id}" declined by user. Task workflow should use an alternative or mark the capability blocked.`, "E_APPROVAL_REQUIRED", EXIT.APPROVAL_REQUIRED);
    }
    const approvalId = p.store.createApproval({ action: `tool.${mode}`, resource: id, sessionId: opt(ctx, "session") ?? undefined, taskId: opt(ctx, "task") ?? undefined });
    p.store.decideApproval(approvalId, "granted", "user");
    const code = executeArgv(resolveArgvTokens(method.argv ?? []), ctx);
    if (code !== 0) {
      const status: ToolStatus = { state: "failed", tutrexInstalled: entry.status.tutrexInstalled, lastCheckedAt: nowIso(), lastError: `installer exited ${code}` };
      saveStatus(p, id, status);
      p.store.recordEvent("ToolInstalled", { tool: id, method: method.id, result: "failed", exitCode: code });
      exportProjectState(p);
      throw new TutrexError(`installation of "${id}" failed (exit ${code}). The dependency is NOT available; see the installer output above.`, "E_INSTALL");
    }
    const detection = detectTool(entry);
    const verification = runToolVerification(entry);
    if (!detection.found || !verification.ok) {
      const status: ToolStatus = { state: "failed", tutrexInstalled: false, lastCheckedAt: nowIso(), lastError: verification.detail };
      saveStatus(p, id, status);
      p.store.recordEvent("ToolInstalled", { tool: id, method: method.id, result: "verification-failed", detail: verification.detail });
      exportProjectState(p);
      throw new TutrexError(`"${id}" installer ran but verification failed: ${verification.detail}. Recorded as failed; do not treat the capability as available.`, "E_INSTALL");
    }
    const status: ToolStatus = {
      state: "installed",
      version: detection.version ?? undefined,
      path: detection.path ?? undefined,
      source: method.manager ?? method.id,
      installedAt: nowIso(),
      tutrexInstalled: true,
      lastCheckedAt: nowIso(),
    };
    saveStatus(p, id, status);
    p.store.recordEvent("ToolInstalled", {
      tool: id, method: method.id, approvalId,
      version: status.version, path: status.path, source: status.source,
      verification: verification.detail,
    }, { sessionId: opt(ctx, "session") ?? undefined, taskId: opt(ctx, "task") ?? undefined });
    exportProjectState(p);
    console.log(`\nTool "${id}" installed and verified: ${status.version ?? "unknown version"} at ${status.path} (recorded in the tool registry).`);
  } finally {
    p.store.close();
  }
}

export async function cmdToolsRemove(ctx: CmdCtx): Promise<void> {
  const id = requireArg(ctx, 0, "tool id");
  const p = openProject(process.cwd());
  try {
    const entry = findEntry(p, id);
    if (!entry.status.tutrexInstalled && !has(ctx, "force")) {
      throw new TutrexError(`refusing to remove "${id}": TUTREX did not install/register it. Tools not installed by TUTREX are removed only with explicit authorization (--force --approve).`, "E_APPROVAL_REQUIRED", EXIT.APPROVAL_REQUIRED);
    }
    if (!entry.uninstall?.argv?.length) {
      console.log(`No automated uninstall command is registered for "${id}".\n${entry.uninstall?.instructions ?? "Remove it via the method used to install it, then run `tutrex tools check`."}`);
      return;
    }
    console.log(`Uninstall plan for "${id}" (registered by TUTREX: ${entry.status.tutrexInstalled}):\n  ${entry.uninstall.argv.join(" ")}`);
    const approved = await confirmAction(ctx, `Remove tool "${id}"?`);
    if (!approved) throw new TutrexError(`removal of "${id}" declined`, "E_APPROVAL_REQUIRED", EXIT.APPROVAL_REQUIRED);
    const code = executeArgv(entry.uninstall.argv, ctx);
    if (code !== 0) throw new TutrexError(`uninstall of "${id}" failed (exit ${code})`, "E_INSTALL");
    saveStatus(p, id, { state: "removed", tutrexInstalled: false, lastCheckedAt: nowIso() });
    p.store.recordEvent("ToolInstalled", { tool: id, result: "removed" });
    exportProjectState(p);
    console.log(`Tool "${id}" removed and registry updated.`);
  } finally { p.store.close(); }
}

export function cmdToolsVerify(ctx: CmdCtx): void {
  const id = requireArg(ctx, 0, "tool id");
  const location = locationOpt(ctx);
  withProject((p) => {
    const entry = findEntry(p, id);
    const detection = detectTool(entry, process.env, process.platform, location);
    const verification = detection.found ? runToolVerification(entry, process.env, location, detection) : { ok: false, detail: detection.detail ?? "not found" };
    const { status } = checkedStatus(entry, entry.status, process.env, location);
    saveStatus(p, id, status);
    p.store.recordEvent("CheckpointCreated", { toolVerified: id, ok: verification.ok, detail: redactSecrets(verification.detail) });
    if (ctx.json) { print(ctx, "", { id, detection, verification: verification.ok, detail: verification.detail, status }); return; }
    console.log(`Tool "${id}": ${detection.found ? `found ${detection.version ?? ""} at ${detection.path}` : "MISSING"}\nVerification: ${verification.ok ? "ok" : "FAILED"} — ${verification.detail}`);
    if (!verification.ok) process.exitCode = 1;
  });
}

export function cmdToolsAdd(ctx: CmdCtx): void {
  const file = requireArg(ctx, 0, "tool definition YAML file");
  const text = fs.readFileSync(path.isAbsolute(file) ? file : path.join(process.cwd(), file), "utf8");
  const parsed = parseYaml<unknown>(text, file);
  const candidates = Array.isArray(parsed)
    ? asArray(parsed, file)
    : (asRecord(parsed, file).tools !== undefined ? asArray(asRecord(parsed, file).tools, `${file}.tools`) : [parsed]);
  const defs = candidates.map((c, i) => validateToolDefinition(c, `${file}[${i}]`));
  withProject((p) => {
    const { custom } = loadProjectTools(p.projectDir);
    const merged = new Map(custom.map((d) => [d.id, d]));
    for (const d of defs) {
      if (merged.has(d.id) && !has(ctx, "force")) throw new TutrexError(`tool "${d.id}" already exists in the registry; use --force to replace its definition`, "E_CONFLICT", EXIT.CONFLICT);
      merged.set(d.id, d);
    }
    saveProjectTools(p.projectDir, [...merged.values()]);
    p.store.recordEvent("CheckpointCreated", { toolRegistered: defs.map((d) => d.id).join(",") });
    console.log(`Registered tool definition(s): ${defs.map((d) => d.id).join(", ")}. Run \`tutrex tools check\` to detect them.`);
  });
}
