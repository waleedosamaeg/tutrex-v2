import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const CLI = path.join(REPO_ROOT, "dist", "cli.js");

export function distUrl(rel) {
  return pathToFileURL(path.join(REPO_ROOT, "dist", rel)).href;
}

export function tmpRoot(prefix = "tutrex-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function testEnv(extra = {}) {
  const home = extra.TUTREX_HOME || tmpRoot("tutrex-home-");
  const env = {
    ...process.env,
    TUTREX_HOME: home,
    // Startup update notices stay OFF in tests (no real network); the
    // self-update tests opt back in with TUTREX_NO_UPDATE_CHECK: "0".
    TUTREX_NO_UPDATE_CHECK: "1",
    // Never let tests touch the developer's real global library/install
    // unless a test explicitly overrides the root (extra wins).
    TUTREX_LIBRARY_HOME: path.join(home, "skills-library"),
    TUTREX_INSTALL_ROOT: path.join(home, "install"),
    ...extra,
  };
  // Windows carries the path list as "Path"; normalize so plain-object env
  // consumers reading env.PATH (findExecutable, spawn env) both work.
  const pathValue = env.PATH || env.Path;
  if (pathValue) { env.PATH = pathValue; env.Path = pathValue; }
  return env;
}

export function runCli(args, opts = {}) {
  const res = spawnSync(process.execPath, [CLI, ...args], {
    cwd: opts.cwd || REPO_ROOT,
    env: opts.env || testEnv(opts.envExtra),
    input: opts.input,
    encoding: "utf8",
    timeout: opts.timeoutMs ?? 120000,
  });
  return { status: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
}

export function runCliAsync(args, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd: opts.cwd || REPO_ROOT,
      env: opts.env || testEnv(opts.envExtra),
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => { try { child.kill(); } catch {} }, opts.timeoutMs ?? 120000);
    child.stdout.on("data", (d) => { stdout += String(d); });
    child.stderr.on("data", (d) => { stderr += String(d); });
    child.on("close", (code) => { clearTimeout(timer); resolve({ status: code, stdout, stderr }); });
    child.on("error", (e) => { clearTimeout(timer); resolve({ status: -1, stdout, stderr: stderr + String(e) }); });
    if (opts.input) child.stdin.end(opts.input); else child.stdin.end();
  });
}

/** Create a fresh initialized project in a temp dir (with spaces by default). */
export function makeProject(t, opts = {}) {
  const base = tmpRoot("tutrex-proj-");
  const dir = path.join(base, opts.dirName || "my pentest ünicode");
  const env = testEnv();
  const res = runCli(["init", dir, ...(opts.learning ? ["--learning"] : [])], { env });
  if (res.status !== 0) {
    throw new Error(`init failed (${res.status}): ${res.stdout}\n${res.stderr}`);
  }
  t.after(() => {
    try { fs.rmSync(base, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(env.TUTREX_HOME, { recursive: true, force: true }); } catch {}
  });
  return { projectDir: dir, env, base };
}

export function runIn(project, args, opts = {}) {
  return runCli(args, { cwd: project.projectDir, env: project.env, ...opts });
}

export function readJson(p) {
  return JSON.parse(fs.readFileSync(p, "utf8"));
}
