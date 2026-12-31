import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { REPO_ROOT, tmpRoot, testEnv, runCli } from "./helpers.mjs";

function copyTree(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dest, e.name);
    if (e.isDirectory()) copyTree(s, d);
    else fs.copyFileSync(s, d);
  }
}

function makeStaged(base, versionOverride) {
  const staged = path.join(base, "staged");
  const app = path.join(staged, "app");
  copyTree(path.join(REPO_ROOT, "dist"), path.join(app, "dist"));
  copyTree(path.join(REPO_ROOT, "templates"), path.join(app, "templates"));
  fs.copyFileSync(path.join(REPO_ROOT, "runtime-pin.json"), path.join(app, "runtime-pin.json"));
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
  if (versionOverride) pkg.version = versionOverride;
  fs.writeFileSync(path.join(app, "package.json"), JSON.stringify(pkg, null, 2));
  copyTree(path.join(REPO_ROOT, "node_modules", "yaml"), path.join(app, "node_modules", "yaml"));
  fs.mkdirSync(path.join(staged, "runtime"), { recursive: true });
  const nodeName = process.platform === "win32" ? "node.exe" : "node";
  fs.copyFileSync(process.execPath, path.join(staged, "runtime", nodeName));
  fs.writeFileSync(path.join(staged, "VERSION"), versionOverride || pkg.version);
  return staged;
}

function runLauncher(launcherPath, args = ["--version"]) {
  if (process.platform === "win32") {
    const res = spawnSync("cmd.exe", ["/d", "/c", `"${launcherPath}" ${args.join(" ")}`], {
      encoding: "utf8", shell: false, timeout: 60000, windowsVerbatimArguments: true,
    });
    return { status: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
  }
  const res = spawnSync(launcherPath, args, { encoding: "utf8", shell: false, timeout: 60000 });
  return { status: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
}

test("per-user self-install, upgrade preserves previous, rollback works, uninstall is guarded", (t) => {
  const base = tmpRoot("tutrex-install-test-");
  const env = testEnv({ TUTREX_INSTALL_ROOT: path.join(base, "install root") });
  const root = env.TUTREX_INSTALL_ROOT;
  t.after(() => { try { fs.rmSync(base, { recursive: true, force: true }); } catch {} });

  const v1 = makeStaged(path.join(base, "v1"));
  const pkgVersion = JSON.parse(fs.readFileSync(path.join(v1, "app", "package.json"), "utf8")).version;
  const install1 = runCli(["self-install", "--source", v1], { env });
  assert.equal(install1.status, 0, install1.stdout + install1.stderr);
  let record = JSON.parse(fs.readFileSync(path.join(root, "installation.json"), "utf8"));
  assert.equal(record.currentVersion, pkgVersion);
  const launcher = path.join(root, "bin", process.platform === "win32" ? "tutrex.cmd" : "tutrex");
  assert.ok(fs.existsSync(launcher), "launcher written");
  assert.match(runLauncher(launcher).stdout, new RegExp(pkgVersion.replace(/\./g, "\\.")));

  // Upgrade to a newer staged version.
  const v2 = makeStaged(path.join(base, "v2"), "1.1.1");
  assert.equal(runCli(["self-install", "--source", v2], { env }).status, 0);
  record = JSON.parse(fs.readFileSync(path.join(root, "installation.json"), "utf8"));
  assert.equal(record.currentVersion, "1.1.1");
  assert.equal(record.previousVersion, pkgVersion);
  assert.ok(fs.existsSync(path.join(root, "versions", pkgVersion)), "previous version preserved");
  assert.match(runLauncher(launcher).stdout, /1\.1\.1/);

  // Rollback reactivates previous without deleting anything.
  assert.equal(runCli(["update", "--rollback"], { env }).status, 0);
  assert.match(runLauncher(launcher).stdout, new RegExp(pkgVersion.replace(/\./g, "\\.")));
  assert.ok(fs.existsSync(path.join(root, "versions", "1.1.1")), "rolled-back version still on disk");

  // Uninstall without approval is refused; with approval removes only install root.
  const refused = runCli(["uninstall"], { env });
  assert.equal(refused.status, 5);
  assert.equal(runCli(["uninstall", "--approve"], { env }).status, 0);
  assert.ok(!fs.existsSync(path.join(root, "bin")), "bin removed");
  assert.ok(!fs.existsSync(path.join(root, "installation.json")), "record removed");
});

test("interrupted/corrupt staged install leaves the working installation untouched", (t) => {
  const base = tmpRoot("tutrex-install-corrupt-");
  const env = testEnv({ TUTREX_INSTALL_ROOT: path.join(base, "install") });
  const root = env.TUTREX_INSTALL_ROOT;
  t.after(() => { try { fs.rmSync(base, { recursive: true, force: true }); } catch {} });
  const good = makeStaged(path.join(base, "good"));
  const goodInstall = runCli(["self-install", "--source", good], { env });
  assert.equal(goodInstall.status, 0, goodInstall.stdout + goodInstall.stderr);
  const before = fs.readFileSync(path.join(root, "installation.json"), "utf8");
  const bad = makeStaged(path.join(base, "bad"), "1.1.2");
  fs.writeFileSync(path.join(bad, "app", "dist", "cli.js"), "this is not valid javascript !!!");
  const res = runCli(["self-install", "--source", bad], { env });
  assert.notEqual(res.status, 0, "corrupt staged runtime must fail its smoke test");
  assert.equal(fs.readFileSync(path.join(root, "installation.json"), "utf8"), before, "installation record untouched");
  const leftovers = fs.readdirSync(root).filter((f) => f.startsWith(".staging"));
  assert.deepEqual(leftovers, [], "staging cleaned up");
});

test("update from a release archive verifies SHA-256 and rejects mismatches", (t) => {
  const base = tmpRoot("tutrex-update-test-");
  const env = testEnv({ TUTREX_INSTALL_ROOT: path.join(base, "install") });
  const root = env.TUTREX_INSTALL_ROOT;
  t.after(() => { try { fs.rmSync(base, { recursive: true, force: true }); } catch {} });
  const good = makeStaged(path.join(base, "good"));
  assert.equal(runCli(["self-install", "--source", good], { env }).status, 0);

  // Build a v1.1.3 archive with system tar + SHA256SUMS.
  const staged2 = makeStaged(path.join(base, "next"), "1.1.3");
  const archiveDir = path.join(base, "release");
  fs.mkdirSync(archiveDir, { recursive: true });
  const archiveName = process.platform === "win32" ? "tutrex-1.1.3-windows-x64.zip" : "tutrex-1.1.3-linux-x64.tar.gz";
  const archivePath = path.join(archiveDir, archiveName);
  const tarArgs = process.platform === "win32"
    ? ["-a", "-cf", archivePath, "-C", path.dirname(staged2), path.basename(staged2)]
    : ["-czf", archivePath, "-C", path.dirname(staged2), path.basename(staged2)];
  const tarBin = process.platform === "win32" && fs.existsSync(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe"))
    ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe")
    : "tar";
  const tarRes = spawnSync(tarBin, tarArgs, { encoding: "utf8", timeout: 300000 });
  assert.equal(tarRes.status, 0, tarRes.stderr);
  const digest = createHash("sha256").update(fs.readFileSync(archivePath)).digest("hex");
  fs.writeFileSync(path.join(archiveDir, "SHA256SUMS"), `${digest}  ${archiveName}\n`);

  // Corrupt checksum must be rejected and leave installation untouched.
  const badSums = path.join(base, "SHA256SUMS.bad");
  fs.writeFileSync(badSums, `${"0".repeat(64)}  ${archiveName}\n`);
  const rejected = runCli(["update", "apply", "--from-file", archivePath, "--checksums", badSums, "--approve"], { env });
  assert.notEqual(rejected.status, 0);
  let record = JSON.parse(fs.readFileSync(path.join(root, "installation.json"), "utf8"));
  assert.notEqual(record.currentVersion, "1.1.3");

  // Correct checksum applies the update atomically.
  const applied = runCli(["update", "apply", "--from-file", archivePath, "--checksums", path.join(archiveDir, "SHA256SUMS"), "--approve"], { env });
  assert.equal(applied.status, 0, applied.stdout + applied.stderr);
  record = JSON.parse(fs.readFileSync(path.join(root, "installation.json"), "utf8"));
  assert.equal(record.currentVersion, "1.1.3");
});
