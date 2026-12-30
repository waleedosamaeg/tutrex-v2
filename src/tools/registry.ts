import * as fs from "node:fs";
import * as path from "node:path";
import { TutrexError, asArray, asRecord, optString, nowIso } from "../errors.js";
import { atomicWriteFile, backupFile, sha256 } from "../atomic.js";
import { tutrexDir } from "../paths.js";
import { parseYaml, stringifyYaml } from "../yamlio.js";
import { findExecutable } from "../platform.js";
import { runCaptureSync } from "../run.js";
import { TOOL_CATALOG, type ToolDefinition, type InstallMethod } from "./catalog.js";
import { redactSecrets } from "../redact.js";

export type ToolState = "unknown" | "present" | "missing" | "installed" | "failed" | "removed";

export interface ToolStatus {
  state: ToolState;
  version?: string;
  path?: string;
  source?: string;
  installedAt?: string;
  tutrexInstalled: boolean;
  lastCheckedAt?: string;
  lastError?: string;
}

export interface ToolEntry extends ToolDefinition {
  status: ToolStatus;
}

export function validateToolDefinition(raw: unknown, pathLabel: string): ToolDefinition {
  const rec = asRecord(raw, pathLabel);
  const id = optString(rec.id);
  if (!id || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) throw new TutrexError(`${pathLabel}.id must be lowercase kebab-case`, "E_VALIDATION");
  const name = optString(rec.name) ?? id;
  const detection = asRecord(rec.detection ?? {}, `${pathLabel}.detection`);
  const executables = Array.isArray(detection.executables) ? detection.executables.filter((x): x is string => typeof x === "string") : [];
  if (executables.length === 0) throw new TutrexError(`${pathLabel}.detection.executables must name at least one executable`, "E_VALIDATION");
  const versionArgs = Array.isArray(detection.versionArgs) ? detection.versionArgs.filter((x): x is string => typeof x === "string") : ["--version"];
  const methodsRaw = Array.isArray(rec.installMethods) ? rec.installMethods : [];
  const installMethods: InstallMethod[] = methodsRaw.map((m, i) => {
    const mr = asRecord(m, `${pathLabel}.installMethods[${i}]`);
    const type = optString(mr.type) ?? "guide";
    if (!["package-manager", "guide", "manual"].includes(type)) {
      throw new TutrexError(`${pathLabel}.installMethods[${i}].type must be package-manager|guide|manual`, "E_VALIDATION");
    }
    const argv = Array.isArray(mr.argv) ? mr.argv.filter((x): x is string => typeof x === "string") : undefined;
    if (type === "package-manager" && (!argv || argv.length === 0)) {
      throw new TutrexError(`${pathLabel}.installMethods[${i}]: package-manager methods require an argv array (never a shell string)`, "E_VALIDATION");
    }
    return {
      id: optString(mr.id) ?? `method-${i + 1}`,
      type: type as InstallMethod["type"],
      manager: optString(mr.manager),
      argv,
      instructions: optString(mr.instructions),
      requiresPrivilege: mr.requiresPrivilege === true,
      platforms: Array.isArray(mr.platforms) ? mr.platforms.filter((x): x is string => typeof x === "string") : ["windows", "linux", "macos"],
      note: optString(mr.note),
    };
  });
  const strArr = (v: unknown, dflt: string[]): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : dflt;
  const verRec = Array.isArray(rec.verification) ? null : (rec.verification as Record<string, unknown> | undefined);
  return {
    id, name,
    description: optString(rec.description) ?? "",
    purpose: optString(rec.purpose) ?? "",
    officialUrl: optString(rec.officialUrl) ?? "",
    releaseSource: optString(rec.releaseSource),
    supportedOs: strArr(rec.supportedOs, ["windows", "linux", "macos"]),
    supportedArch: strArr(rec.supportedArch, ["x64", "arm64"]),
    detection: { executables, versionArgs },
    installMethods,
    verification: verRec && Array.isArray(verRec.argv)
      ? { argv: (verRec.argv as unknown[]).filter((x): x is string => typeof x === "string"), expectContains: optString(verRec.expectContains) }
      : undefined,
    requiresPrivilege: rec.requiresPrivilege === true,
    dependencies: strArr(rec.dependencies, []),
    license: optString(rec.license),
    checksum: optString(rec.checksum),
    updatePolicy: optString(rec.updatePolicy) ?? "manual, approval-gated",
    uninstall: isRecordLike(rec.uninstall)
      ? {
          argv: Array.isArray((rec.uninstall as Record<string, unknown>).argv)
            ? ((rec.uninstall as Record<string, unknown>).argv as unknown[]).filter((x): x is string => typeof x === "string")
            : undefined,
          instructions: optString((rec.uninstall as Record<string, unknown>).instructions),
        }
      : undefined,
    securityNotes: optString(rec.securityNotes),
  };
}

function isRecordLike(v: unknown): boolean {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function defaultToolEntries(): ToolEntry[] {
  return TOOL_CATALOG.map((d) => ({ ...d, status: { state: "unknown", tutrexInstalled: false } }));
}

export function toolRegistryPath(projectDir: string): string {
  return path.join(tutrexDir(projectDir), "tool-registry.yaml");
}

export function loadProjectTools(projectDir: string): { entries: ToolEntry[]; custom: ToolDefinition[] } {
  const p = toolRegistryPath(projectDir);
  const custom: ToolDefinition[] = [];
  if (fs.existsSync(p)) {
    const parsed = asRecord(parseYaml<unknown>(fs.readFileSync(p, "utf8"), "tool-registry.yaml"), "tool-registry.yaml");
    const tools = Array.isArray(parsed.tools) ? parsed.tools : [];
    tools.forEach((t, i) => custom.push(validateToolDefinition(t, `tools[${i}]`)));
  }
  const byId = new Map<string, ToolEntry>();
  for (const d of TOOL_CATALOG) byId.set(d.id, { ...d, status: { state: "unknown", tutrexInstalled: false } });
  for (const d of custom) byId.set(d.id, { ...d, status: { state: "unknown", tutrexInstalled: false } });
  return { entries: [...byId.values()], custom };
}

export function saveProjectTools(projectDir: string, custom: ToolDefinition[]): string {
  const p = toolRegistryPath(projectDir);
  if (fs.existsSync(p)) backupFile(p, path.join(tutrexDir(projectDir), "backups"));
  const text = stringifyYaml({ schemaVersion: 1, tools: custom });
  atomicWriteFile(p, text);
  return sha256(text);
}

export interface DetectionResult {
  found: boolean;
  path: string | null;
  executable: string | null;
  version: string | null;
  versionLine: string;
}

export function detectTool(def: ToolDefinition, env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): DetectionResult {
  for (const exe of def.detection.executables) {
    const found = findExecutable(exe, env, platform);
    if (!found) continue;
    let version: string | null = null;
    let versionLine = "";
    try {
      const res = runCaptureSync(found, def.detection.versionArgs, { timeoutMs: 8000, env });
      const text = (res.stdout + res.stderr).trim();
      versionLine = text.split(/\r?\n/)[0] ?? "";
      const m = /(\d+\.\d+(?:\.\d+)?(?:[-+][A-Za-z0-9.-]+)?)/.exec(text);
      version = m ? m[1] : versionLine || null;
    } catch { /* version unknown */ }
    return { found: true, path: found, executable: exe, version, versionLine };
  }
  return { found: false, path: null, executable: null, version: null, versionLine: "" };
}

export function runToolVerification(def: ToolDefinition, env: NodeJS.ProcessEnv = process.env): { ok: boolean; detail: string } {
  const argv = def.verification?.argv ?? def.detection.versionArgs;
  const exeName = def.detection.executables[0];
  const exe = findExecutable(argv[0] ?? exeName, env);
  if (!exe) return { ok: false, detail: `executable "${argv[0] ?? exeName}" not found` };
  const rest = argv.length > 0 && argv[0] === exe ? argv.slice(1) : argv.slice(1);
  const res = runCaptureSync(exe, rest.length ? rest : def.detection.versionArgs, { timeoutMs: 10000, env });
  const text = res.stdout + res.stderr;
  if (res.code !== 0 && res.code !== null) return { ok: false, detail: `verification command exited ${res.code}: ${redactSecrets(text.trim().slice(0, 300))}` };
  if (def.verification?.expectContains && !text.includes(def.verification.expectContains)) {
    return { ok: false, detail: `verification output missing "${def.verification.expectContains}": ${redactSecrets(text.trim().slice(0, 300))}` };
  }
  return { ok: true, detail: redactSecrets(text.trim().split(/\r?\n/)[0] ?? "ok") };
}

export function chooseInstallMethod(def: ToolDefinition, os: string, managerId: string | null): InstallMethod | null {
  const candidates = def.installMethods.filter((m) => m.platforms.includes(os));
  if (candidates.length === 0) return null;
  if (managerId) {
    const byManager = candidates.find((m) => m.manager === managerId && m.type === "package-manager");
    if (byManager) return byManager;
  }
  return candidates.find((m) => m.type === "package-manager") ?? candidates[0];
}

export function describeInstallPlan(def: ToolDefinition, method: InstallMethod): string {
  const lines = [
    `Tool: ${def.name} (${def.id})`,
    `Purpose: ${def.purpose || def.description}`,
    `Official source: ${def.releaseSource ?? def.officialUrl}`,
    `Method: ${method.id} (${method.type})${method.manager ? ` via ${method.manager}` : ""}`,
    `Requires elevated privileges: ${method.requiresPrivilege ? "YES" : "no"}`,
  ];
  if (method.argv && method.argv.length) lines.push(`Exact command (argv, no shell): ${method.argv.join(" ")}`);
  if (method.instructions) lines.push(`Instructions: ${method.instructions}`);
  if (method.note) lines.push(`Note: ${method.note}`);
  if (def.securityNotes) lines.push(`Security: ${def.securityNotes}`);
  return lines.join("\n");
}

export function serializeToolEntry(e: ToolEntry): Record<string, unknown> {
  return {
    id: e.id, name: e.name, description: e.description, purpose: e.purpose,
    officialUrl: e.officialUrl, releaseSource: e.releaseSource,
    supportedOs: e.supportedOs, supportedArch: e.supportedArch,
    detection: e.detection, installMethods: e.installMethods,
    verification: e.verification, requiresPrivilege: e.requiresPrivilege,
    dependencies: e.dependencies, license: e.license, checksum: e.checksum,
    updatePolicy: e.updatePolicy, uninstall: e.uninstall, securityNotes: e.securityNotes,
    status: e.status,
  };
}

export function checkedStatus(def: ToolDefinition, prev: ToolStatus | undefined, env: NodeJS.ProcessEnv = process.env): { status: ToolStatus; detection: DetectionResult } {
  const detection = detectTool(def, env);
  const checkedAt = nowIso();
  if (!detection.found) {
    return { status: { ...(prev ?? { tutrexInstalled: false }), state: prev?.tutrexInstalled ? "installed" : "missing", path: undefined, version: undefined, lastCheckedAt: checkedAt, tutrexInstalled: prev?.tutrexInstalled ?? false }, detection };
  }
  const verification = runToolVerification(def, env);
  const state: ToolState = prev?.tutrexInstalled ? "installed" : "present";
  return {
    status: {
      state,
      version: detection.version ?? undefined,
      path: detection.path ?? undefined,
      source: prev?.source,
      installedAt: prev?.installedAt,
      tutrexInstalled: prev?.tutrexInstalled ?? false,
      lastCheckedAt: checkedAt,
      lastError: verification.ok ? undefined : verification.detail,
    },
    detection,
  };
}
