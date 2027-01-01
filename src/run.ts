import { spawn, spawnSync, type SpawnSyncReturns } from "node:child_process";

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** True when output exceeded the capture bound and was cut off. */
  truncated: boolean;
  durationMs: number;
}

export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  input?: string;
  inheritStdio?: boolean;
  /** Per-stream capture bound in bytes (async path truncates; sync uses it as maxBuffer). */
  maxOutputBytes?: number;
}

const DEFAULT_TIMEOUT = 30_000;
const DEFAULT_MAX_OUTPUT = 10 * 1024 * 1024;
const KILL_GRACE_MS = 2_000;

function quoteCmdArg(arg: string): string {
  if (/[\s"&|<>^%]/.test(arg)) return `"${arg.replace(/"/g, '\\"')}"`;
  return arg;
}

/**
 * Arguments routed through cmd.exe cannot be made safe by quoting alone:
 * inside a `cmd /c` line, `%VAR%` still expands and `"` still toggles
 * quoting, and CR/LF would start a new command. Refuse those characters
 * outright instead of building an injectable command line. Curated argv
 * (version probes, package-manager installs) never needs them.
 */
function assertCmdSafe(kind: string, value: string): void {
  if (/[\u0000-\u001f\u007f]/.test(value) || value.includes("%") || value.includes('"')) {
    throw new Error(`refusing .cmd/.bat execution: ${kind} contains a control character, "%", or a double quote, which cannot be passed safely through cmd.exe`);
  }
}

/**
 * Node cannot spawn .cmd/.bat files directly (security restriction). Route
 * them through cmd.exe with a quoted argv string. Args here are internal,
 * curated argv arrays (version probes, package-manager installs) — never
 * raw user shell text.
 */
function normalizeCommand(command: string, args: string[]): { command: string; args: string[] } {
  if (process.platform === "win32" && /\.(cmd|bat)$/i.test(command)) {
    assertCmdSafe("command", command);
    for (const arg of args) assertCmdSafe("argument", arg);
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
  const started = Date.now();
  const normalized = normalizeCommand(command, args);
  const res: SpawnSyncReturns<string> = spawnSync(normalized.command, normalized.args, {
    cwd: opts.cwd,
    env: opts.env ?? process.env,
    timeout: opts.timeoutMs ?? DEFAULT_TIMEOUT,
    input: opts.input,
    encoding: "utf8",
    shell: false,
    stdio: opts.inheritStdio ? "inherit" : ["pipe", "pipe", "pipe"],
    maxBuffer: opts.maxOutputBytes ?? DEFAULT_MAX_OUTPUT,
  });
  const errCode = (res.error as NodeJS.ErrnoException | undefined)?.code;
  return {
    code: res.status,
    stdout: opts.inheritStdio ? "" : (res.stdout ?? ""),
    stderr: opts.inheritStdio ? "" : (res.stderr ?? ""),
    timedOut: errCode === "ETIMEDOUT",
    truncated: errCode === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER",
    durationMs: Date.now() - started,
  };
}

export function runCapture(command: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve) => {
    const started = Date.now();
    const normalized = normalizeCommand(command, args);
    const child = spawn(normalized.command, normalized.args, {
      cwd: opts.cwd,
      env: opts.env ?? process.env,
      shell: false,
      stdio: opts.inheritStdio ? "inherit" : ["pipe", "pipe", "pipe"],
    });
    const maxOutput = opts.maxOutputBytes ?? DEFAULT_MAX_OUTPUT;
    let stdout = "";
    let stderr = "";
    let truncated = false;
    let timedOut = false;
    let settled = false;
    const append = (current: string, chunk: string): string => {
      if (current.length >= maxOutput) { truncated = true; return current; }
      if (current.length + chunk.length > maxOutput) {
        truncated = true;
        return current + chunk.slice(0, maxOutput - current.length);
      }
      return current + chunk;
    };
    const killTimer = setTimeout(() => {
      timedOut = true;
      try { child.kill(); } catch { /* already gone */ }
      // Escalate so a process ignoring SIGTERM cannot hang the caller forever.
      setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* already gone */ } }, KILL_GRACE_MS).unref?.();
    }, opts.timeoutMs ?? DEFAULT_TIMEOUT);
    child.stdout?.on("data", (d) => { stdout = append(stdout, String(d)); });
    child.stderr?.on("data", (d) => { stderr = append(stderr, String(d)); });
    child.stdin?.on("error", () => { /* child exited before consuming input */ });
    if (opts.input !== undefined) {
      child.stdin?.end(opts.input);
    }
    const done = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(killTimer);
      resolve({
        code,
        stdout: opts.inheritStdio ? "" : stdout,
        stderr: opts.inheritStdio ? "" : stderr,
        timedOut,
        truncated,
        durationMs: Date.now() - started,
      });
    };
    child.on("error", () => done(null));
    child.on("close", (code) => done(code));
  });
}
