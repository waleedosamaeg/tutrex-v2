import * as fs from "node:fs";
import * as path from "node:path";
import { runCaptureSync } from "./run.js";
import { runtimePin, nodeMeetsMinimum, compareVersions } from "./version.js";

export type OsName = "windows" | "linux" | "macos" | "unknown";
export type ArchName = "x64" | "arm64" | "ia32" | "unknown";

export interface PackageManagerInfo {
  id: string;
  path: string | null;
}

export interface ShellInfo {
  name: string;
  path: string | null;
  isPowerShell: boolean;
  isCmd: boolean;
  scriptShimsBlocked: boolean | null; // true when .ps1 execution is restricted
}

export interface OpenCodeInfo {
  found: boolean;
  path: string | null;
  version: string | null;
}

export interface PlatformInfo {
  os: OsName;
  osLabel: string;
  arch: ArchName;
  releaseTarget: string;
  isWSL: boolean;
  isKali: boolean;
  distroId: string | null;
  distroName: string | null;
  shell: ShellInfo;
  packageManagers: PackageManagerInfo[];
  primaryPackageManager: string | null;
  node: { version: string; meetsMinimum: boolean; bundledPin: string; isBundledRuntime: boolean };
  opencode: OpenCodeInfo;
}

const PACKAGE_MANAGERS = ["winget", "choco", "scoop", "apt", "dnf", "yum", "pacman", "apk", "zypper", "brew"];

export function execExtensions(env: NodeJS.ProcessEnv, platform: string): string[] {
  if (platform !== "win32") return [""];
  const raw = env.PATHEXT || ".COM;.EXE;.BAT;.CMD;.VBS;.JS;.WSF;.WSH;.MSC";
  return raw.split(";").map((s) => s.trim()).filter(Boolean);
}

/** Cross-platform executable lookup (where/which behaviour) without a shell. */
export function findExecutable(
  name: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: string = process.platform,
): string | null {
  const exts = execExtensions(env, platform);
  const hasSep = name.includes("/") || name.includes(path.sep);
  const candidates: string[] = [];
  if (hasSep) {
    candidates.push(name);
  } else {
    // Windows exposes the path list as "Path"; Node's process.env aliases it,
    // but plain-object envs (and some harnesses) may only carry one casing.
    const pathVar = env.PATH || (env as NodeJS.ProcessEnv).Path || "";
    for (const dir of pathVar.split(path.delimiter)) {
      if (!dir) continue;
      for (const ext of exts) candidates.push(path.join(dir, name + ext));
    }
    candidates.push(name);
  }
  for (const c of candidates) {
    try {
      const st = fs.statSync(c);
      if (!st.isFile()) continue;
      if (platform !== "win32" && (st.mode & 0o111) === 0) continue;
      return c;
    } catch { /* next */ }
  }
  return null;
}

export function parseOsRelease(content: string): { id: string | null; name: string | null } {
  let id: string | null = null;
  let name: string | null = null;
  for (const line of content.split(/\r?\n/)) {
    const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
    if (!m) continue;
    const val = m[2].replace(/^"|"$/g, "");
    if (m[1] === "ID") id = val.toLowerCase();
    if (m[1] === "NAME" || m[1] === "PRETTY_NAME") name = val;
  }
  return { id, name };
}

export interface DetectOptions {
  platform?: string;
  arch?: string;
  env?: NodeJS.ProcessEnv;
  osReleaseContent?: string | null;
  procVersionContent?: string | null;
  checkOpenCode?: boolean;
}

export function detectShell(env: NodeJS.ProcessEnv, platform: string): ShellInfo {
  const override = env.TUTREX_SHELL;
  let raw = override || env.SHELL || "";
  let name = raw ? path.basename(raw).replace(/\.(exe|cmd|ps1)$/i, "").toLowerCase() : "";
  const isWin = platform === "win32";
  if (!name) {
    if (isWin) name = env.PSModulePath ? "powershell" : "cmd";
    else name = "bash";
  }
  const isPowerShell = name.includes("powershell") || name === "pwsh";
  return {
    name,
    path: raw && raw.includes(path.sep) ? raw : name ? findExecutable(name === "powershell" ? "powershell" : name, env, platform) : null,
    isPowerShell,
    isCmd: name === "cmd",
    scriptShimsBlocked: null,
  };
}

/** Best-effort PowerShell execution-policy probe (Windows only). Never modifies policy. */
export function probePowerShellPolicy(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): boolean | null {
  if (platform !== "win32") return null;
  const ps = findExecutable("powershell", env, platform);
  if (!ps) return null;
  try {
    const res = runCaptureSync(ps, ["-NoProfile", "-NonInteractive", "-Command", "(Get-ExecutionPolicy)|Out-String"], {
      timeoutMs: 30000,
      env,
    });
    const policy = res.stdout.trim().toUpperCase();
    if (["RESTRICTED", "ALLSIGNED"].includes(policy)) return true;
    if (policy.length > 0) return false;
  } catch { /* unknown */ }
  return null;
}

export function detectOpenCode(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): OpenCodeInfo {
  const foundPath = findExecutable("opencode", env, platform);
  if (!foundPath) return { found: false, path: null, version: null };
  let version: string | null = null;
  try {
    const res = runCaptureSync(foundPath, ["--version"], { timeoutMs: 8000, env });
    const m = /(\d+\.\d+\.\d+)/.exec(res.stdout + res.stderr);
    if (m) version = m[1];
  } catch { /* version unknown */ }
  return { found: true, path: foundPath, version };
}

export function mapArch(arch: string): ArchName {
  if (arch === "x64" || arch === "arm64" || arch === "ia32") return arch;
  return "unknown";
}

export function releaseTarget(os: OsName, arch: ArchName): string {
  const osPart = os === "windows" ? "windows" : os === "macos" ? "macos" : os === "linux" ? "linux" : "unknown";
  return `${osPart}-${arch}`;
}

export function detectPlatform(opts: DetectOptions = {}): PlatformInfo {
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const arch = mapArch(opts.arch ?? process.arch);
  const os: OsName = platform === "win32" ? "windows" : platform === "darwin" ? "macos" : platform === "linux" ? "linux" : "unknown";

  let osRelease = opts.osReleaseContent ?? null;
  if (osRelease === null && platform === "linux") {
    try { osRelease = fs.readFileSync("/etc/os-release", "utf8"); } catch { osRelease = null; }
  }
  let procVersion = opts.procVersionContent ?? null;
  if (procVersion === null && platform === "linux") {
    try { procVersion = fs.readFileSync("/proc/version", "utf8"); } catch { procVersion = null; }
  }
  const parsed = osRelease ? parseOsRelease(osRelease) : { id: null, name: null };
  const isKali = parsed.id === "kali" || env.TUTREX_TEST_DISTRO === "kali";
  const isWSL = Boolean(env.WSL_DISTRO_NAME || env.WSL_INTEROP) || /microsoft|wsl/i.test(procVersion ?? "");

  const shell = detectShell(env, platform);
  const packageManagers: PackageManagerInfo[] = PACKAGE_MANAGERS.map((id) => ({
    id,
    path: findExecutable(id, env, platform),
  }));
  const present = packageManagers.filter((p) => p.path !== null).map((p) => p.id);
  let primary: string | null = null;
  if (present.length > 0) {
    const preference = os === "windows" ? ["winget", "scoop", "choco"] : os === "macos" ? ["brew"] : ["apt", "dnf", "pacman", "apk", "zypper", "yum"];
    primary = preference.find((p) => present.includes(p)) ?? present[0];
  }

  const pin = runtimePin();
  const nodeVersion = process.versions.node;
  const isBundled = Boolean(env.TUTREX_BUNDLED_RUNTIME) || compareVersions(nodeVersion, pin.bundledNodeVersion) === 0;

  return {
    os,
    osLabel: os === "windows" ? "Windows" : os === "macos" ? "macOS" : os === "linux" ? (isKali ? "Kali Linux" : "Linux") : platform,
    arch,
    releaseTarget: releaseTarget(os, arch),
    isWSL,
    isKali,
    distroId: parsed.id,
    distroName: parsed.name,
    shell,
    packageManagers,
    primaryPackageManager: primary,
    node: {
      version: nodeVersion,
      meetsMinimum: nodeMeetsMinimum(nodeVersion, pin.minimumDevelopmentNode),
      bundledPin: pin.bundledNodeVersion,
      isBundledRuntime: isBundled,
    },
    opencode: opts.checkOpenCode === false ? { found: false, path: null, version: null } : detectOpenCode(env, platform),
  };
}
