import { spawn, spawnSync, type SpawnSyncReturns } from "node:child_process";

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  input?: string;
  inheritStdio?: boolean;
}

const DEFAULT_TIMEOUT = 30_000;

function quoteCmdArg(arg: string): string {
  if (/[\s"&|<>^%]/.test(arg)) return `"${arg.replace(/"/g, '\\"')}"`;
  return arg;
}

/**
 * Node cannot spawn .cmd/.bat files directly (security restriction). Route
 * them through cmd.exe with a quoted argv string. Args here are internal,
 * curated argv arrays (version probes, package-manager installs) — never
 * raw user shell text.
 */
function normalizeCommand(command: string, args: string[]): { command: string; args: string[] } {
  if (process.platform === "win32" && /\.(cmd|bat)$/i.test(command)) {
    const line = [command, ...args].map(quoteCmdArg).join(" ");
    return { command: process.env.ComSpec || "cmd.exe", args: ["/d", "/s", "/c", line] };
  }
  return { command, args };
}

/**
 * Run a command with an argv array and NO shell. User input is never
 * interpolated into a shell command string.
 */
export function runCaptureSync(command: string, args: string[], opts: RunOptions = {}): RunResult {
  const normalized = normalizeCommand(command, args);
  const res: SpawnSyncReturns<string> = spawnSync(normalized.command, normalized.args, {
    cwd: opts.cwd,
    env: opts.env ?? process.env,
    timeout: opts.timeoutMs ?? DEFAULT_TIMEOUT,
    input: opts.input,
    encoding: "utf8",
    shell: false,
    stdio: opts.inheritStdio ? "inherit" : ["pipe", "pipe", "pipe"],
    maxBuffer: 10 * 1024 * 1024,
  });
  const timedOut = Boolean((res.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT");
  return {
    code: res.status,
    stdout: opts.inheritStdio ? "" : (res.stdout ?? ""),
    stderr: opts.inheritStdio ? "" : (res.stderr ?? ""),
    timedOut,
  };
}

export function runCapture(command: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve) => {
    const normalized = normalizeCommand(command, args);
    const child = spawn(normalized.command, normalized.args, {
      cwd: opts.cwd,
      env: opts.env ?? process.env,
      shell: false,
      stdio: opts.inheritStdio ? "inherit" : ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill(); } catch { /* already gone */ }
    }, opts.timeoutMs ?? DEFAULT_TIMEOUT);
    child.stdout?.on("data", (d) => { stdout += String(d); });
    child.stderr?.on("data", (d) => { stderr += String(d); });
    if (opts.input !== undefined) {
      child.stdin?.end(opts.input);
    }
    child.on("error", () => {
      clearTimeout(timer);
      resolve({ code: null, stdout, stderr, timedOut });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout: opts.inheritStdio ? "" : stdout, stderr: opts.inheritStdio ? "" : stderr, timedOut });
    });
  });
}
