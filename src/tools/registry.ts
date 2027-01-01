import * as fs from "node:fs";
import * as path from "node:path";
import { TutrexError, asArray, asRecord, optString, nowIso } from "../errors.js";
import { atomicWriteFile, backupFile, sha256 } from "../atomic.js";
import { tutrexDir, userDataRoot } from "../paths.js";
import { parseYaml, stringifyYaml } from "../yamlio.js";
import { findExecutable } from "../platform.js";
import { runCaptureSync } from "../run.js";
import { TOOL_CATALOG, type ToolDefinition, type InstallMethod, type CapabilityKind, type CapabilityMode, type EgressLevel } from "./catalog.js";
import { redactSecrets } from "../redact.js";
import { compareVersions } from "../version.js";

export type ToolState = "unknown" | "present" | "missing" | "installed" | "failed" | "removed";

/** Health separates "found on disk/env" from "verified usable" (CAPABILITY_LAYER.md 11.4). */
export type ToolHealth = "missing" | "present-unverified" | "verified" | "degraded" | "stale" | "failed";

export interface LocationStatus {
  state: ToolState;
  health?: ToolHealth;
  version?: string;
  path?: string;
  lastCheckedAt?: string;
  lastError?: string;
}

export interface ToolStatus {
  state: ToolState;
  version?: string;
  path?: string;
  source?: string;
  installedAt?: string;
  tutrexInstalled: boolean;
  lastCheckedAt?: string;
  lastError?: string;
  /** Verified-usability health at the primary (most recently checked) location. */
  health?: ToolHealth;
  /** Location of the primary record: local|wsl|kali|docker. */
  location?: string;
  lastVerifiedAt?: string;
  /** Per-location records; the flat fields above mirror the primary location. */
  locations?: Record<string, LocationStatus>;
}

export interface ToolEntry extends ToolDefinition {
  status: ToolStatus;
}

const CAPABILITY_KINDS: CapabilityKind[] = ["executable", "dataset", "external-service", "harness-capability"];

export function validateToolDefinition(raw: unknown, pathLabel: string): ToolDefinition {
  const rec = asRecord(raw, pathLabel);
  const id = optString(rec.id);
  if (!id || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) throw new TutrexError(`${pathLabel}.id must be lowercase kebab-case`, "E_VALIDATION");
  const name = optString(rec.name) ?? id;
  const strList = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length > 0) : [];
  const detection = asRecord(rec.detection ?? {}, `${pathLabel}.detection`);
  const executables = strList(detection.executables);
  const paths = strList(detection.paths);
  const envVar = optString(detection.envVar);
  const envVars = strList(detection.envVars);
  const datasetRoots = strList(detection.datasetRoots);
  const sentinels = strList(detection.sentinels);
  const selfReport = detection.selfReport === true;
  const kindRaw = optString(rec.kind);
  if (kindRaw !== undefined && !CAPABILITY_KINDS.includes(kindRaw as CapabilityKind)) {
    throw new TutrexError(`${pathLabel}.kind must be ${CAPABILITY_KINDS.join("|")}`, "E_VALIDATION");
  }
  const kind: CapabilityKind = (kindRaw as CapabilityKind | undefined)
    ?? (selfReport ? "harness-capability"
      : (datasetRoots.length > 0 || sentinels.length > 0 || paths.length > 0) ? "dataset"
      : (envVar || envVars.length > 0) ? "external-service"
      : "executable");
  if (kind === "executable" && executables.length === 0) {
    throw new TutrexError(`${pathLabel}.detection.executables must name at least one executable`, "E_VALIDATION");
  }
  if (kind === "dataset" && datasetRoots.length === 0 && paths.length === 0 && sentinels.length === 0) {
    throw new TutrexError(`${pathLabel}.detection for a dataset must name datasetRoots and/or sentinels/paths`, "E_VALIDATION");
  }
  if (kind === "external-service" && !envVar && envVars.length === 0 && executables.length === 0) {
    throw new TutrexError(`${pathLabel}.detection for an external-service must name envVar/envVars (or an executable)`, "E_VALIDATION");
  }
  const versionArgs = Array.isArray(detection.versionArgs) ? detection.versionArgs.filter((x): x is string => typeof x === "string") : (kind === "executable" ? ["--version"] : []);
  const locations = strList(detection.locations);
  const modeRaw = optString(rec.mode);
  if (modeRaw !== undefined && !["passive", "active", "both"].includes(modeRaw)) {
    throw new TutrexError(`${pathLabel}.mode must be passive|active|both`, "E_VALIDATION");
  }
  const egressRaw = optString(rec.egressLevel);
  if (egressRaw !== undefined && !["none", "query-metadata", "submit-content"].includes(egressRaw)) {
    throw new TutrexError(`${pathLabel}.egressLevel must be none|query-metadata|submit-content`, "E_VALIDATION");
  }
  const authRec = isRecordLike(rec.auth) ? (rec.auth as Record<string, unknown>) : null;
  const authType = optString(authRec?.type);
  if (authType !== undefined && authType !== null && !["none", "api-key", "account"].includes(authType)) {
    throw new TutrexError(`${pathLabel}.auth.type must be none|api-key|account`, "E_VALIDATION");
  }
  const methodsRaw = Array.isArray(rec.installMethods) ? rec.installMethods : [];
  const installMethods: InstallMethod[] = methodsRaw.map((m, i) => {
    const mr = asRecord(m, `${pathLabel}.installMethods[${i}]`);
    const type = optString(mr.type) ?? "guide";
    if (!["package-manager", "guide", "manual", "git-clone"].includes(type)) {
      throw new TutrexError(`${pathLabel}.installMethods[${i}].type must be package-manager|guide|manual|git-clone`, "E_VALIDATION");
    }
    const argv = Array.isArray(mr.argv) ? mr.argv.filter((x): x is string => typeof x === "string") : undefined;
    if ((type === "package-manager" || type === "git-clone") && (!argv || argv.length === 0)) {
      throw new TutrexError(`${pathLabel}.installMethods[${i}]: ${type} methods require an argv array (never a shell string)`, "E_VALIDATION");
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
  const mode: CapabilityMode = (modeRaw as CapabilityMode | undefined)
    ?? (kind === "dataset" || kind === "external-service" ? "passive" : "both");
  const egressLevel: EgressLevel = (egressRaw as EgressLevel | undefined)
    ?? (kind === "external-service" ? "query-metadata" : "none");
  const authEnv = optString(authRec?.env) ?? envVar ?? envVars[0];
  return {
    id, name,
    description: optString(rec.description) ?? "",
    purpose: optString(rec.purpose) ?? "",
    officialUrl: optString(rec.officialUrl) ?? "",
    releaseSource: optString(rec.releaseSource),
    supportedOs: strArr(rec.supportedOs, ["windows", "linux", "macos"]),
    supportedArch: strArr(rec.supportedArch, ["x64", "arm64"]),
    detection: {
      executables, versionArgs,
      ...(paths.length ? { paths } : {}),
      ...(envVar ? { envVar } : {}),
      ...(envVars.length ? { envVars } : {}),
      ...(datasetRoots.length ? { datasetRoots } : {}),
      ...(sentinels.length ? { sentinels } : {}),
      ...(locations.length ? { locations } : {}),
      ...(selfReport ? { selfReport: true } : {}),
    },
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
    kind,
    phases: strArr(rec.phases, []),
    mode,
    auth: { type: (authType as CapabilityAuthType | undefined) ?? (authEnv ? "api-key" : "none"), ...(authEnv ? { env: authEnv } : {}) },
    egressLevel,
    egressNote: optString(rec.egressNote),
    outputFormat: optString(rec.outputFormat),
    parserId: optString(rec.parserId),
    minVersion: optString(rec.minVersion),
  };
}

type CapabilityAuthType = "none" | "api-key" | "account";

/** Fill Capability Layer defaults for catalog literals that predate the fields. */
export function normalizeToolDefinition(def: ToolDefinition): ToolDefinition {
  const kind: CapabilityKind = def.kind
    ?? (def.detection.selfReport ? "harness-capability"
      : (def.detection.datasetRoots?.length || def.detection.sentinels?.length) ? "dataset"
      : (def.detection.envVar || def.detection.envVars?.length) ? "external-service"
      : "executable");
  return {
    ...def,
    detection: { ...def.detection, locations: def.detection.locations ?? ["local"] },
    kind,
    phases: def.phases ?? [],
    mode: def.mode ?? (kind === "dataset" || kind === "external-service" ? "passive" : "both"),
    auth: def.auth ?? (def.detection.envVar || def.detection.envVars?.[0]
      ? { type: "api-key", env: def.detection.envVar ?? def.detection.envVars![0] }
      : { type: "none" }),
    egressLevel: def.egressLevel ?? (kind === "external-service" ? "query-metadata" : "none"),
  };
}

function isRecordLike(v: unknown): boolean {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function defaultToolEntries(): ToolEntry[] {
  return TOOL_CATALOG.map((d) => ({ ...normalizeToolDefinition(d), status: { state: "unknown", tutrexInstalled: false } }));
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
  for (const d of TOOL_CATALOG) byId.set(d.id, { ...normalizeToolDefinition(d), status: { state: "unknown", tutrexInstalled: false } });
  for (const d of custom) byId.set(d.id, { ...normalizeToolDefinition(d), status: { state: "unknown", tutrexInstalled: false } });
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
  location: string;
  kind?: CapabilityKind;
  /** Dataset root that matched (sentinel-bearing), when applicable. */
  root?: string | null;
  sentinelsFound?: string[];
  sentinelsMissing?: string[];
  /** true when all required env vars are present (names only; values never surface). */
  envPresent?: boolean;
  selfReportRequired?: boolean;
  detail?: string;
}

/** Resolve `{userDataRoot}` tokens in install argv (shared per-user folder, D2). */
export function resolveArgvTokens(argv: string[], env: NodeJS.ProcessEnv = process.env): string[] {
  const root = userDataRoot(env);
  return argv.map((a) => a.split("{userDataRoot}").join(root));
}

/** Absolute dataset roots for a definition, in detection-precedence order. */
export function resolveDatasetRoots(def: ToolDefinition, env: NodeJS.ProcessEnv = process.env): string[] {
  const out: string[] = [];
  for (const r of def.detection.datasetRoots ?? []) {
    const abs = r === "user-resources"
      ? path.join(userDataRoot(env), "resources", def.id)
      : r.startsWith("system:")
        ? r.slice("system:".length)
        : r.split("{userDataRoot}").join(userDataRoot(env));
    if (!out.includes(abs)) out.push(abs);
  }
  for (const p of def.detection.paths ?? []) if (!out.includes(p)) out.push(p);
  return out;
}

export function serviceEnvNames(def: ToolDefinition): string[] {
  const names = [...(def.detection.envVars ?? []), ...(def.detection.envVar ? [def.detection.envVar] : []), ...(def.auth?.env ? [def.auth.env] : [])];
  return [...new Set(names)];
}

/** Sentinel check against one explicit root (used by atomic dataset updates). */
export function verifyDatasetRoot(def: ToolDefinition, root: string): { ok: boolean; detail: string; found: string[]; missing: string[] } {
  const { found, missing } = splitSentinels(def, root);
  const total = (def.detection.sentinels ?? []).length;
  if (missing.length > 0) return { ok: false, detail: `dataset incomplete at ${root}: missing sentinel(s) ${missing.join(", ")}`, found, missing };
  return { ok: true, detail: `dataset complete at ${root} (${found.length}/${total} sentinel(s))`, found, missing };
}

function splitSentinels(def: ToolDefinition, root: string): { found: string[]; missing: string[] } {
  const sentinels = def.detection.sentinels ?? [];
  const found: string[] = [];
  const missing: string[] = [];
  for (const s of sentinels) {
    let ok = false;
    try { ok = fs.existsSync(path.join(root, s)); } catch { ok = false; }
    (ok ? found : missing).push(s);
  }
  return { found, missing };
}

function detectDatasetLocal(def: ToolDefinition, env: NodeJS.ProcessEnv, location: string): DetectionResult {
  const base = { location, kind: "dataset" as CapabilityKind, executable: null, version: null, versionLine: "" };
  let best: { root: string; found: string[]; missing: string[] } | null = null;
  for (const root of resolveDatasetRoots(def, env)) {
    const split = splitSentinels(def, root);
    const rootExists = (() => { try { return fs.existsSync(root); } catch { return false; } })();
    if (!rootExists) continue;
    const candidate = { root, ...split };
    if (!best || candidate.found.length > best.found.length) best = candidate;
    if (split.missing.length === 0) break;
  }
  if (!best) return { ...base, found: false, path: null, root: null, sentinelsFound: [], sentinelsMissing: def.detection.sentinels ?? [], detail: "no dataset root found (system location or shared user resources folder)" };
  const found = best.found.length > 0 || (def.detection.sentinels ?? []).length === 0;
  return {
    ...base, found, path: best.root, root: best.root,
    sentinelsFound: best.found, sentinelsMissing: best.missing,
    detail: found ? `dataset root present at ${best.root} (${best.found.length}/${(def.detection.sentinels ?? []).length} sentinels)` : "dataset root present but no sentinels found",
  };
}

function detectServiceLocal(def: ToolDefinition, env: NodeJS.ProcessEnv, location: string): DetectionResult {
  const names = serviceEnvNames(def);
  const present = names.filter((n) => typeof env[n] === "string" && (env[n] as string).length > 0);
  const missing = names.filter((n) => !present.includes(n));
  const found = names.length > 0 && missing.length === 0;
  return {
    found, path: null, executable: null, version: null, versionLine: "",
    location, kind: "external-service", envPresent: found,
    detail: names.length === 0
      ? "no env var required"
      : found
        ? `env configured (${present.join(", ")} present; values never recorded); provider not contacted`
        : `env not configured (missing: ${missing.join(", ")}; names only)`,
  };
}

const SAFE_PROBE_TOKEN = /^[A-Za-z0-9][A-Za-z0-9._+\-]*(?:\/[A-Za-z0-9._+\-~]+)*$/;

function detectInWsl(def: ToolDefinition, env: NodeJS.ProcessEnv, platform: string, location: string): DetectionResult {
  const base = { location, kind: normalizeToolDefinition(def).kind, executable: null, version: null, versionLine: "" };
  if (platform !== "win32") return { ...base, found: false, path: null, detail: `${location} probes run from a Windows host with WSL; not applicable here` };
  const wslExe = findExecutable("wsl", env, platform) ?? findExecutable("wsl.exe", env, platform);
  if (!wslExe) return { ...base, found: false, path: null, detail: "wsl.exe not found on PATH; location detection unavailable" };
  const kind = base.kind;
  if (kind === "dataset") {
    const roots = ["/usr/share/seclists", "~/.local/share/tutrex/resources/seclists"];
    const sentinels = def.detection.sentinels ?? [];
    if (!sentinels.length || !sentinels.every((s) => SAFE_PROBE_TOKEN.test(s) && !s.includes(".."))) {
      return { ...base, found: false, path: null, detail: "unsafe or missing sentinel spec for remote probe" };
    }
    const script = roots.map((r) => sentinels.map((s) => `[ -e "${r}/${s}" ] && echo "FOUND:${r}"`).join("; ")).join("; ");
    try {
      const res = runCaptureSync(wslExe, ["-e", "sh", "-lc", script], { timeoutMs: 8000, env });
      const line = (res.stdout + res.stderr).split(/\r?\n/).map((l) => l.trim()).find((l) => l.startsWith("FOUND:"));
      if (!line) return { ...base, found: false, path: null, detail: "no dataset sentinel found inside WSL" };
      const root = line.slice("FOUND:".length);
      const hit = sentinels.filter((s) => (res.stdout + res.stderr).includes(`FOUND:${root}`));
      return { ...base, found: true, path: root, root, sentinelsFound: hit, sentinelsMissing: sentinels.filter((s) => !hit.includes(s)), detail: `dataset detected inside ${location} at ${root} (detection only)` };
    } catch { return { ...base, found: false, path: null, detail: `${location} probe failed` }; }
  }
  if (kind !== "executable") return { ...base, found: false, path: null, detail: "env-based services are configured per-location; detection inside WSL is deferred" };
  const exe = def.detection.executables[0];
  // The probe script is interpolated into `sh -lc`, so every token must be
  // inert: no shell metacharacters, no "=" assignments, no ".." segments.
  const SAFE_VERSION_ARG = /^--?[A-Za-z0-9][A-Za-z0-9._+\-]*$/;
  if (!exe || !SAFE_PROBE_TOKEN.test(exe) || exe.split("/").includes("..") || !def.detection.versionArgs.every((a) => SAFE_PROBE_TOKEN.test(a) || SAFE_VERSION_ARG.test(a))) {
    return { ...base, found: false, path: null, detail: "unsafe probe spec; skipping remote detection" };
  }
  const args = def.detection.versionArgs.join(" ");
  const script = `P=$(command -v ${exe} 2>/dev/null); if [ -n "$P" ]; then echo "PATH:$P"; ${exe} ${args} 2>&1 | head -n 3; fi`;
  try {
    const res = runCaptureSync(wslExe, ["-e", "sh", "-lc", script], { timeoutMs: 8000, env });
    const text = res.stdout + res.stderr;
    const pathLine = text.split(/\r?\n/).find((l) => l.startsWith("PATH:"));
    if (!pathLine) return { ...base, found: false, path: null, detail: `not found inside ${location} (detection only)` };
    const m = /(\d+\.\d+(?:\.\d+)?(?:[-+][A-Za-z0-9.-]+)?)/.exec(text);
    return { ...base, found: true, path: pathLine.slice("PATH:".length), executable: exe, version: m ? m[1] : null, versionLine: text.split(/\r?\n/).find((l) => !l.startsWith("PATH:")) ?? "", detail: `detected inside ${location} (execution deferred; CAPABILITY_LAYER.md D5)` };
  } catch { return { ...base, found: false, path: null, detail: `${location} probe failed` }; }
}

export function detectTool(defRaw: ToolDefinition, env: NodeJS.ProcessEnv = process.env, platform: string = process.platform, location = "local"): DetectionResult {
  const def = normalizeToolDefinition(defRaw);
  const kind = def.kind;
  if (kind === "harness-capability" || def.detection.selfReport) {
    return { found: false, path: null, executable: null, version: null, versionLine: "", location, kind, selfReportRequired: true, detail: "harness capability: the running Agent must self-report availability; the CLI cannot verify it" };
  }
  if (location === "docker") {
    return { found: false, path: null, executable: null, version: null, versionLine: "", location, kind, detail: "docker location declared only; execution/detection is a deferred follow-up (CAPABILITY_LAYER.md 11.11)" };
  }
  if ((location === "wsl" || location === "kali") && platform === "win32") {
    return detectInWsl(def, env, platform, location);
  }
  if (location !== "local") {
    return { found: false, path: null, executable: null, version: null, versionLine: "", location, kind, detail: `location "${location}" probes run from a Windows host; not applicable here` };
  }
  if (kind === "dataset") return detectDatasetLocal(def, env, location);
  if (kind === "external-service") return detectServiceLocal(def, env, location);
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
    return { found: true, path: found, executable: exe, version, versionLine, location, kind };
  }
  return { found: false, path: null, executable: null, version: null, versionLine: "", location, kind };
}

export function runToolVerification(defRaw: ToolDefinition, env: NodeJS.ProcessEnv = process.env, location = "local", detection?: DetectionResult): { ok: boolean; verified?: boolean; detail: string } {
  const def = normalizeToolDefinition(defRaw);
  const kind = def.kind;
  if (kind === "harness-capability" || def.detection.selfReport) {
    return { ok: false, detail: "harness capability: running Agent must self-report availability; CLI cannot verify" };
  }
  if (kind === "dataset") {
    const det = detection ?? detectTool(def, env, process.platform, location);
    if (!det.found) return { ok: false, detail: "dataset root not found" };
    const missing = det.sentinelsMissing ?? [];
    if (missing.length > 0) return { ok: false, detail: `dataset incomplete at ${det.root}: missing sentinel(s) ${missing.join(", ")}` };
    return { ok: true, detail: `dataset complete at ${det.root} (${(det.sentinelsFound ?? []).length} sentinel(s))` };
  }
  if (kind === "external-service") {
    // Presence of configuration is NOT provider verification (11.4):
    // ok=true (configured) but verified=false until an approved ping.
    const names = serviceEnvNames(def);
    if (names.length === 0) return { ok: true, verified: false, detail: "no env var required; provider not contacted" };
    const missing = names.filter((n) => !(env[n] && env[n].length > 0));
    if (missing.length > 0) return { ok: false, detail: `env missing: ${missing.join(", ")} (names only; provider not contacted)` };
    return { ok: true, verified: false, detail: `env configured (${names.join(", ")} present; values never recorded); provider not contacted` };
  }
  if (location !== "local") {
    const det = detection ?? detectTool(def, env, process.platform, location);
    if (!det.found) return { ok: false, detail: `not found in ${location}` };
    if (def.verification?.expectContains && !(det.versionLine + (det.path ?? "")).includes(def.verification.expectContains) && det.version === null) {
      return { ok: false, detail: `remote probe found binary but no usable version output` };
    }
    return { ok: true, verified: false, detail: redactSecrets(`detected in ${location} (detection only): ${det.versionLine || det.path || "present"}`) };
  }
  const argv = def.verification?.argv ?? def.detection.versionArgs;
  const exeName = def.detection.executables[0];
  const exe = findExecutable(argv[0] ?? exeName, env);
  if (!exe) return { ok: false, detail: `executable "${argv[0] ?? exeName}" not found` };
  const rest = argv.slice(1);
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

export function describeInstallPlan(defRaw: ToolDefinition, method: InstallMethod): string {
  const def = normalizeToolDefinition(defRaw);
  const lines = [
    `Tool: ${def.name} (${def.id})`,
    `Purpose: ${def.purpose || def.description}`,
    `Official source: ${def.releaseSource ?? def.officialUrl}`,
    `Kind: ${def.kind} | Mode: ${def.mode} | Phases: ${(def.phases ?? []).join(",") || "(tooling)"}`,
    `Auth: ${def.auth?.type ?? "none"}${def.auth?.env ? ` (env var ${def.auth.env}; value never recorded)` : ""} | Egress: ${def.egressLevel ?? "none"}${def.egressNote ? ` — ${def.egressNote}` : ""}`,
    `Method: ${method.id} (${method.type})${method.manager ? ` via ${method.manager}` : ""}`,
    `Requires elevated privileges: ${method.requiresPrivilege ? "YES" : "no"}`,
  ];
  if (method.argv && method.argv.length) lines.push(`Exact command (argv, no shell): ${resolveArgvTokens(method.argv).join(" ")}`);
  if (method.instructions) lines.push(`Instructions: ${method.instructions}`);
  if (method.note) lines.push(`Note: ${method.note}`);
  if (def.securityNotes) lines.push(`Security: ${def.securityNotes}`);
  return lines.join("\n");
}

export function serializeToolEntry(eRaw: ToolEntry): Record<string, unknown> {
  const e = { ...normalizeToolDefinition(eRaw), status: eRaw.status };
  return {
    id: e.id, name: e.name, description: e.description, purpose: e.purpose,
    officialUrl: e.officialUrl, releaseSource: e.releaseSource,
    supportedOs: e.supportedOs, supportedArch: e.supportedArch,
    detection: e.detection, installMethods: e.installMethods,
    verification: e.verification, requiresPrivilege: e.requiresPrivilege,
    dependencies: e.dependencies, license: e.license, checksum: e.checksum,
    updatePolicy: e.updatePolicy, uninstall: e.uninstall, securityNotes: e.securityNotes,
    kind: e.kind, phases: e.phases, mode: e.mode, auth: e.auth,
    egressLevel: e.egressLevel, egressNote: e.egressNote,
    outputFormat: e.outputFormat, parserId: e.parserId, minVersion: e.minVersion,
    status: e.status,
  };
}

export function checkedStatus(defRaw: ToolDefinition, prev: ToolStatus | undefined, env: NodeJS.ProcessEnv = process.env, location = "local"): { status: ToolStatus; detection: DetectionResult } {
  const def = normalizeToolDefinition(defRaw);
  const detection = detectTool(def, env, process.platform, location);
  const checkedAt = nowIso();
  const tutrexInstalled = prev?.tutrexInstalled ?? false;
  const mergeLocations = (loc: LocationStatus): Record<string, LocationStatus> => ({ ...(prev?.locations ?? {}), [location]: loc });

  if (detection.selfReportRequired) {
    const loc: LocationStatus = { state: "unknown", health: "present-unverified", lastCheckedAt: checkedAt, lastError: detection.detail };
    return {
      status: {
        ...(prev ?? { tutrexInstalled: false }),
        state: "unknown", health: "present-unverified", location,
        path: undefined, version: undefined,
        lastCheckedAt: checkedAt, lastError: detection.detail,
        tutrexInstalled, locations: mergeLocations(loc),
      },
      detection,
    };
  }
  if (!detection.found) {
    const state: ToolState = tutrexInstalled && location === "local" ? "installed" : "missing";
    const loc: LocationStatus = { state, health: "missing", lastCheckedAt: checkedAt, lastError: detection.detail };
    return {
      status: {
        ...(prev ?? { tutrexInstalled: false }),
        state, health: "missing", location,
        path: undefined, version: undefined,
        lastCheckedAt: checkedAt, lastVerifiedAt: undefined,
        lastError: detection.detail, tutrexInstalled,
        locations: mergeLocations(loc),
      },
      detection,
    };
  }
  const verification = runToolVerification(def, env, location, detection);
  let health: ToolHealth = verification.ok ? (verification.verified === false ? "present-unverified" : "verified") : "degraded";
  let lastError = verification.ok ? undefined : verification.detail;
  if (def.minVersion && detection.version && compareVersions(detection.version, def.minVersion) < 0) {
    health = "degraded";
    lastError = `version ${detection.version} is below catalog minimum ${def.minVersion}`;
  }
  const state: ToolState = tutrexInstalled && location === "local" ? "installed" : "present";
  const loc: LocationStatus = {
    state, health,
    version: detection.version ?? undefined,
    path: detection.path ?? undefined,
    lastCheckedAt: checkedAt,
    lastError,
  };
  return {
    status: {
      state,
      health,
      location,
      version: detection.version ?? undefined,
      path: detection.path ?? undefined,
      source: prev?.source,
      installedAt: prev?.installedAt,
      tutrexInstalled,
      lastCheckedAt: checkedAt,
      lastVerifiedAt: verification.ok && verification.verified !== false ? checkedAt : prev?.lastVerifiedAt,
      lastError,
      locations: mergeLocations(loc),
    },
    detection,
  };
}
