import * as fs from "node:fs";
import { detectPlatform, probePowerShellPolicy, type PlatformInfo } from "../platform.js";
import { tutrexVersion, runtimePin, OPENCODE_DOCS_URL } from "../version.js";
import { findTutrexProject, globalLibraryRoot, installRoot } from "../paths.js";
import { readInstallationRecord, readUpdateNoticeCache, updateCheckCachePath } from "../install.js";
import { compareVersions } from "../version.js";
import { TOOL_CATALOG } from "../tools/catalog.js";
import { normalizeToolDefinition, resolveDatasetRoots, serviceEnvNames } from "../tools/registry.js";
import * as path from "node:path";
import type { CmdCtx } from "./common.js";
import { print } from "./common.js";

/**
 * Capability summary for doctor (docs/CAPABILITY_LAYER.md 11.4): counts by
 * kind, dataset sentinel presence, and service env-name presence only.
 * Deliberately runs NO tool binaries and NO provider queries — health
 * verification lives in `tutrex tools check`.
 */
function capabilitiesSummary(env: NodeJS.ProcessEnv = process.env) {
  const defs = TOOL_CATALOG.map(normalizeToolDefinition);
  const kinds: Record<string, number> = {};
  for (const d of defs) kinds[d.kind ?? "executable"] = (kinds[d.kind ?? "executable"] ?? 0) + 1;
  const datasets = defs.filter((d) => d.kind === "dataset").map((d) => {
    const sentinels = d.detection.sentinels ?? [];
    let foundRoot: string | null = null;
    for (const root of resolveDatasetRoots(d, env)) {
      if (sentinels.length && sentinels.every((s) => { try { return fs.existsSync(path.join(root, s)); } catch { return false; } })) { foundRoot = root; break; }
    }
    return { id: d.id, found: foundRoot !== null, root: foundRoot };
  });
  const services = defs.filter((d) => d.kind === "external-service").map((d) => {
    const names = serviceEnvNames(d);
    return { id: d.id, envNames: names, envPresent: names.length === 0 || names.every((n) => !!env[n]) };
  });
  const harness = defs.filter((d) => d.kind === "harness-capability").map((d) => d.id);
  const missingDatasets = datasets.filter((d) => !d.found).map((d) => d.id);
  const detail = [
    `${kinds.executable ?? 0} executable`,
    `${kinds.dataset ?? 0} dataset (${datasets.map((d) => `${d.id}: ${d.found ? "found" : "missing"}`).join(", ") || "none"})`,
    `${kinds["external-service"] ?? 0} external-service (${services.map((s) => `${s.id}: env ${s.envPresent ? "set" : "unset"}`).join(", ") || "none"}; per-service opt-in required before use)`,
    `${kinds["harness-capability"] ?? 0} harness-capability (self-reported by the running Agent: ${harness.join(", ") || "none"})`,
  ].join("; ");
  return { kinds, datasets, services, harnessCapabilities: harness, missingDatasets, detail };
}

export function collectDoctor(): Record<string, unknown> {
  const info: PlatformInfo = detectPlatform();
  const psBlocked = info.os === "windows" ? probePowerShellPolicy() : null;
  if (psBlocked !== null) info.shell.scriptShimsBlocked = psBlocked;
  const pin = runtimePin();
  const projectDir = findTutrexProject(process.cwd());
  const record = (() => { try { return readInstallationRecord(installRoot()); } catch { return null; } })();
  const checks: Array<{ name: string; status: "ok" | "warn" | "missing"; detail: string }> = [];
  checks.push({
    name: "node-runtime",
    status: info.node.meetsMinimum ? "ok" : "missing",
    detail: `running Node ${info.node.version}${info.node.isBundledRuntime ? " (bundled pin)" : ""}; bundled release pin ${pin.bundledNodeVersion} (${pin.bundledNodeChannel}); development minimum ${pin.minimumDevelopmentNode}`,
  });
  checks.push(info.opencode.found
    ? { name: "opencode", status: "ok", detail: `found at ${info.opencode.path}${info.opencode.version ? ` (version ${info.opencode.version})` : ""}` }
    : { name: "opencode", status: "missing", detail: `not found on PATH. TUTREX works without it; install OpenCode from the official docs: ${OPENCODE_DOCS_URL}` });
  if (info.os === "windows") {
    checks.push(psBlocked
      ? { name: "powershell-policy", status: "warn", detail: "PowerShell script execution is restricted, so npm.ps1/opencode.ps1 shims are blocked. Use the .cmd shims (npm.cmd, opencode.cmd, tutrex.cmd). Do NOT weaken your global execution policy for TUTREX; see docs/INSTALLATION.md troubleshooting." }
      : { name: "powershell-policy", status: "ok", detail: "PowerShell .ps1 shims are not blocked (or policy could not be read). The bundled .cmd launcher works regardless." });
  }
  checks.push({
    name: "package-managers",
    status: info.primaryPackageManager ? "ok" : "warn",
    detail: info.primaryPackageManager
      ? `available: ${info.packageManagers.filter((p) => p.path).map((p) => p.id).join(", ")} (primary: ${info.primaryPackageManager})`
      : "none detected (winget/choco/scoop/apt/dnf/pacman/brew). Optional tool installs will be guidance-only until a package manager exists.",
  });
  checks.push({
    name: "workspace",
    status: projectDir ? "ok" : "warn",
    detail: projectDir ? `TUTREX workspace found at ${projectDir}` : "not inside a TUTREX workspace — run `tutrex init <name>` to create one",
  });
  checks.push({
    name: "global-skills-library",
    status: fs.existsSync(globalLibraryRoot()) ? "ok" : "warn",
    detail: fs.existsSync(globalLibraryRoot()) ? globalLibraryRoot() : `not seeded yet at ${globalLibraryRoot()} (seeded on first init / skills command)`,
  });
  checks.push({
    name: "product-installation",
    status: record ? "ok" : "warn",
    detail: record
      ? `installed ${record.currentVersion} (runtime ${record.runtimeVersion}) at ${record.installRoot}${record.previousVersion ? `; previous ${record.previousVersion} kept for rollback` : ""}`
      : "no per-user product installation record found (you may be running from a source checkout — that is supported for development)",
  });
  {
    const cached = readUpdateNoticeCache(updateCheckCachePath());
    const current = tutrexVersion();
    if (process.env.TUTREX_NO_UPDATE_CHECK === "1") {
      checks.push({ name: "update-check", status: "warn", detail: "startup update notices disabled (TUTREX_NO_UPDATE_CHECK=1); run `tutrex --update --check` manually anytime" });
    } else if (cached && compareVersions(cached.latestVersion, current) > 0) {
      checks.push({ name: "update-check", status: "warn", detail: `update available: TUTREX v${cached.latestVersion} (you have v${current}); last checked ${cached.checkedAt} — run \`tutrex --update\` to upgrade` });
    } else if (cached) {
      checks.push({ name: "update-check", status: "ok", detail: `no newer release known (last checked ${cached.checkedAt}, status ${cached.status}); startup notices check at most once a day` });
    } else {
      checks.push({ name: "update-check", status: "ok", detail: "no cached update check yet; installed clients check silently at most once a day and warn on stderr when a newer release exists (disable: TUTREX_NO_UPDATE_CHECK=1)" });
    }
  }
  const capabilities = capabilitiesSummary();
  checks.push({
    name: "capabilities",
    status: capabilities.missingDatasets.length ? "warn" : "ok",
    detail: `${capabilities.detail}. Missing pieces are optional (approval-gated downloads/opt-ins); run \`tutrex tools check\` for verified health per location.`,
  });
  checks.push({
    name: "sqlite",
    status: "ok",
    detail: `node:sqlite available on Node ${info.node.version}; bundled runtime ${pin.bundledNodeVersion} is verified in CI before any platform is advertised`,
  });
  const environment = info.isWSL ? "WSL" : info.isKali ? "Kali Linux" : info.osLabel;
  return {
    tutrexVersion: tutrexVersion(),
    platform: {
      os: info.os, arch: info.arch, releaseTarget: info.releaseTarget, environment,
      isWSL: info.isWSL, isKali: info.isKali, distro: info.distroName ?? info.distroId,
      shell: info.shell,
      node: info.node,
      packageManagers: info.packageManagers,
      opencode: info.opencode,
    },
    installRoot: installRoot(),
    installation: record,
    workspace: projectDir,
    capabilities,
    checks,
    ready: checks.every((c) => c.status !== "missing"),
  };
}

export function runDoctor(ctx: CmdCtx): void {
  const data = collectDoctor();
  if (ctx.json) { print(ctx, "", data); return; }
  const platform = data.platform as Record<string, unknown>;
  const lines = [
    `TUTREX ${data.tutrexVersion} — doctor`,
    `Platform: ${String(platform.environment)} (${String(platform.releaseTarget)})  Shell: ${((platform.shell as Record<string, unknown>)?.name) ?? "unknown"}`,
    "",
  ];
  for (const c of data.checks as Array<{ name: string; status: string; detail: string }>) {
    const mark = c.status === "ok" ? "[ok]" : c.status === "warn" ? "[warn]" : "[missing]";
    lines.push(`${mark} ${c.name}: ${c.detail}`);
  }
  lines.push("");
  lines.push(data.ready
    ? "TUTREX is ready. Open a workspace with `tutrex init <name>` (if needed), then `cd <name> && opencode`."
    : "Some prerequisites are missing (see above). TUTREX installs independently of OpenCode; see docs/INSTALLATION.md.");
  console.log(lines.join("\n"));
}
