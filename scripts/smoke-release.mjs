#!/usr/bin/env node
/**
 * Clean-runtime smoke test for a built TUTREX release archive.
 *
 * Usage: node scripts/smoke-release.mjs <extracted-release-dir>
 *        node scripts/smoke-release.mjs --archive <archive> [--target windows-x64]
 *
 * Runs the BUNDLED runtime with an empty PATH (no system Node.js), then:
 * --version, doctor --json, init in a temp workspace (spaces in path),
 * sessions register + status. Exits non-zero on the first failure.
 * This simulates a clean machine; it is labeled as such wherever reported.
 */
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const args = process.argv.slice(2);
// Prefer System32 bsdtar on Windows (Git's GNU tar misparses drive paths).
const TAR = process.platform === "win32" && fs.existsSync(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe"))
  ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe")
  : "tar";
function fail(msg) {
  console.error(`[FAIL] ${msg}`);
  process.exit(1);
}
function ok(msg) { console.log(`[ok] ${msg}`); }

function run(file, runArgs, opts = {}) {
  const res = spawnSync(file, runArgs, {
    encoding: "utf8",
    shell: false,
    timeout: opts.timeoutMs ?? 120000,
    cwd: opts.cwd,
    env: opts.env,
  });
  return { status: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
}

async function main() {
  let stageRoot = args.find((a) => a !== "--archive" && !a.startsWith("--") && args[args.indexOf(a) - 1] !== "--archive");
  let tmpWork = null;
  const archiveIdx = args.indexOf("--archive");
  if (archiveIdx >= 0) {
    const archive = args[archiveIdx + 1];
    if (!archive || !fs.existsSync(archive)) fail(`--archive not found: ${archive}`);
    tmpWork = fs.mkdtempSync(path.join(os.tmpdir(), "tutrex-smoke-"));
    const res = spawnSync(TAR, ["-xf", archive, "-C", tmpWork], { encoding: "utf8", shell: false, timeout: 300000 });
    if (res.status !== 0) fail(`tar extract failed: ${(res.stderr || "").slice(0, 400)}`);
    stageRoot = tmpWork;
  }
  if (!stageRoot) fail("usage: smoke-release.mjs <extracted-dir> | --archive <archive>");
  // Locate app/dist/cli.js (directly or one level nested).
  const candidates = [stageRoot];
  try {
    for (const e of fs.readdirSync(stageRoot, { withFileTypes: true })) {
      if (e.isDirectory()) candidates.push(path.join(stageRoot, e.name));
    }
  } catch {}
  const root = candidates.find((c) => fs.existsSync(path.join(c, "app", "dist", "cli.js")));
  if (!root) fail(`no app/dist/cli.js under ${stageRoot}`);
  const isWin = process.platform === "win32";
  const nodeBin = path.join(root, "runtime", isWin ? "node.exe" : "node");
  if (!fs.existsSync(nodeBin)) fail(`bundled runtime missing at ${nodeBin}`);
  if (!isWin) { try { fs.chmodSync(nodeBin, 0o755); } catch {} }
  const cli = path.join(root, "app", "dist", "cli.js");
  const versionFile = path.join(root, "VERSION");
  const expectedVersion = fs.existsSync(versionFile) ? fs.readFileSync(versionFile, "utf8").trim() : null;

  const emptyBin = fs.mkdtempSync(path.join(os.tmpdir(), "tutrex-empty-path-"));
  const cleanEnv = {
    ...process.env,
    PATH: emptyBin,
    Path: emptyBin,
    PATHEXT: ".EXE",
    TUTREX_HOME: fs.mkdtempSync(path.join(os.tmpdir(), "tutrex-smoke-home-")),
  };
  delete cleanEnv.NODE_OPTIONS;

  const version = run(nodeBin, [cli, "--version"], { env: cleanEnv });
  if (version.status !== 0) fail(`bundled runtime --version failed: ${version.stderr.slice(0, 500)}`);
  ok(`bundled runtime starts without system Node.js: ${version.stdout.trim()}`);
  if (expectedVersion && !version.stdout.includes(expectedVersion)) {
    fail(`version output "${version.stdout.trim()}" does not contain VERSION ${expectedVersion}`);
  }

  const doctor = run(nodeBin, [cli, "doctor", "--json"], { env: cleanEnv, timeoutMs: 180000 });
  if (doctor.status !== 0) fail(`doctor failed: ${doctor.stderr.slice(0, 500)}`);
  const doctorData = JSON.parse(doctor.stdout);
  ok(`doctor: platform=${doctorData.platform.releaseTarget} node=${doctorData.platform.node.version}`);
  if (!doctorData.platform.node.isBundledRuntime && doctorData.platform.node.version !== expectedVersion) {
    console.log("[info] doctor node version differs from pin (pin is verified per-release; see release manifest)");
  }

  const projBase = fs.mkdtempSync(path.join(os.tmpdir(), "tutrex-smoke-proj-"));
  const proj = path.join(projBase, "smoke project");
  const init = run(nodeBin, [cli, "init", proj], { env: cleanEnv, timeoutMs: 180000 });
  if (init.status !== 0) fail(`init failed: ${init.stdout.slice(0, 400)} ${init.stderr.slice(0, 400)}`);
  ok("init works on the bundled runtime");
  const register = run(nodeBin, [cli, "sessions", "register", "--session-id", "ses_smoke"], { env: cleanEnv, cwd: proj });
  if (register.status !== 0) fail(`sessions register failed: ${register.stderr.slice(0, 400)}`);
  const status = run(nodeBin, [cli, "status", "--json"], { env: cleanEnv, cwd: proj });
  if (status.status !== 0) fail(`status failed: ${status.stderr.slice(0, 400)}`);
  const snap = JSON.parse(status.stdout);
  ok(`status exports snapshot (phase=${snap.phase}, events seq=${snap.lastEventSeq})`);

  for (const d of [emptyBin, cleanEnv.TUTREX_HOME, projBase]) {
    try { fs.rmSync(d, { recursive: true, force: true }); } catch {}
  }
  if (tmpWork) { try { fs.rmSync(tmpWork, { recursive: true, force: true }); } catch {} }
  console.log("[ok] SMOKE PASS (clean-runtime simulation: system Node.js removed from PATH)");
}

main().catch((e) => fail(e.message));
