import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { REPO_ROOT, tmpRoot, testEnv, runCli, runCliAsync } from "./helpers.mjs";
import { planSelfUpdate, repositorySlugFromPackageJson } from "../dist/install.js";

function copyTree(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dest, e.name);
    if (e.isDirectory()) copyTree(s, d);
    else fs.copyFileSync(s, d);
  }
}

const LATEST = "9.9.9";

function targetName() {
  const os = process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : "linux";
  return `${os}-${process.arch}`;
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

function systemTar() {
  return process.platform === "win32" && fs.existsSync(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe"))
    ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe")
    : "tar";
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

test("planSelfUpdate picks the platform archive + SHA256SUMS and refuses unverifiable releases", () => {
  const assets = [
    { name: `tutrex-${LATEST}-windows-x64.zip`, size: 10, browser_download_url: "http://x/win.zip" },
    { name: `tutrex-${LATEST}-linux-x64.tar.gz`, size: 10, browser_download_url: "http://x/lin.tar.gz" },
    { name: "SHA256SUMS", size: 10, browser_download_url: "http://x/SHA256SUMS" },
  ];
  const plan = planSelfUpdate({ currentVersion: "1.1.0", latestTag: `v${LATEST}`, assets, target: "windows-x64" });
  assert.equal(plan.upToDate, false);
  assert.equal(plan.archive.name, `tutrex-${LATEST}-windows-x64.zip`);
  assert.equal(plan.checksums.name, "SHA256SUMS");
  const same = planSelfUpdate({ currentVersion: LATEST, latestTag: `v${LATEST}`, assets, target: "windows-x64" });
  assert.equal(same.upToDate, true);
  assert.throws(
    () => planSelfUpdate({ currentVersion: "1.1.0", latestTag: `v${LATEST}`, assets: assets.slice(0, 1), target: "windows-x64" }),
    /SHA256SUMS asset.*missing|no verifiable asset/,
  );
  assert.throws(
    () => planSelfUpdate({ currentVersion: "1.1.0", latestTag: `v${LATEST}`, assets, target: "macos-arm64" }),
    /macos-arm64/,
  );
});

test("default updates repository comes from package.json repository field", () => {
  assert.equal(repositorySlugFromPackageJson(), "waleedosamaeg/tutrex-v2");
});

test("tutrex --update end-to-end against a local release server: check, tampered sums refused, verified update, rollback", async (t) => {
  const base = tmpRoot("tutrex-self-update-");
  const env0 = testEnv({ TUTREX_INSTALL_ROOT: path.join(base, "install") });
  const root = env0.TUTREX_INSTALL_ROOT;
  t.after(() => { try { fs.rmSync(base, { recursive: true, force: true }); } catch {} });

  // Current installation (the repo's own version) via self-install.
  const current = makeStaged(path.join(base, "current"));
  const pkgVersion = JSON.parse(fs.readFileSync(path.join(current, "app", "package.json"), "utf8")).version;
  assert.equal(runCli(["self-install", "--source", current], { env: env0 }).status, 0);

  // Latest release archive + sums.
  const staged2 = makeStaged(path.join(base, "next"), LATEST);
  const archiveName = process.platform === "win32" ? `tutrex-${LATEST}-${targetName()}.zip` : `tutrex-${LATEST}-${targetName()}.tar.gz`;
  const archiveDir = path.join(base, "release");
  fs.mkdirSync(archiveDir, { recursive: true });
  const archivePath = path.join(archiveDir, archiveName);
  const tarArgs = process.platform === "win32"
    ? ["-a", "-cf", archivePath, "-C", path.dirname(staged2), path.basename(staged2)]
    : ["-czf", archivePath, "-C", path.dirname(staged2), path.basename(staged2)];
  const tarRes = spawnSync(systemTar(), tarArgs, { encoding: "utf8", timeout: 300000 });
  assert.equal(tarRes.status, 0, tarRes.stderr);
  const digest = createHash("sha256").update(fs.readFileSync(archivePath)).digest("hex");
  let sumsContent = `${"0".repeat(64)}  ${archiveName}\n`; // tampered first

  const server = http.createServer((req, res) => {
    const port = server.address().port;
    if (req.url === "/repos/test/repo/releases/latest") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        tag_name: `v${LATEST}`,
        name: `TUTREX v${LATEST} (test)`,
        body: "Test release notes for self-update.",
        assets: [
          { name: archiveName, size: fs.statSync(archivePath).size, browser_download_url: `http://127.0.0.1:${port}/dl/${archiveName}` },
          { name: "SHA256SUMS", size: Buffer.byteLength(sumsContent), browser_download_url: `http://127.0.0.1:${port}/dl/SHA256SUMS` },
        ],
      }));
      return;
    }
    if (req.url === `/dl/${archiveName}`) { res.writeHead(200); res.end(fs.readFileSync(archivePath)); return; }
    if (req.url === "/dl/SHA256SUMS") { res.writeHead(200); res.end(sumsContent); return; }
    res.writeHead(404); res.end("nope");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const env = { ...env0, TUTREX_GITHUB_API_BASE: `http://127.0.0.1:${server.address().port}` };

  const before = fs.readFileSync(path.join(root, "installation.json"), "utf8");

  // NOTE: --update calls must use the ASYNC runner — spawnSync would block
  // this process's event loop and deadlock against the local HTTP server.
  // --check reports details without downloading/installing.
  const check = await runCliAsync(["--update", "--check", "--repo", "test/repo"], { env });
  assert.equal(check.status, 0, check.stdout + check.stderr);
  assert.match(check.stdout, new RegExp(LATEST.replace(/\./g, "\\.")));
  assert.match(check.stdout, /Check only/);
  assert.equal(fs.readFileSync(path.join(root, "installation.json"), "utf8"), before);

  // Tampered SHA256SUMS: update refused, installation untouched.
  const tampered = await runCliAsync(["--update", "--approve", "--repo", "test/repo"], { env });
  assert.notEqual(tampered.status, 0);
  assert.match(tampered.stderr, /SHA-256 mismatch|unverified/);
  assert.equal(fs.readFileSync(path.join(root, "installation.json"), "utf8"), before);

  // Correct sums: verified self-update installs the latest version.
  sumsContent = `${digest}  ${archiveName}\n`;
  const updated = await runCliAsync(["--update", "--approve", "--repo", "test/repo"], { env });
  assert.equal(updated.status, 0, updated.stdout + updated.stderr);
  assert.match(updated.stdout, /updated/);
  let record = JSON.parse(fs.readFileSync(path.join(root, "installation.json"), "utf8"));
  assert.equal(record.currentVersion, LATEST);
  assert.equal(record.previousVersion, pkgVersion);
  const launcher = path.join(root, "bin", process.platform === "win32" ? "tutrex.cmd" : "tutrex");
  assert.match(runLauncher(launcher).stdout, /9\.9\.9/);
  assert.ok(fs.existsSync(path.join(root, "versions", pkgVersion)), "previous version preserved for rollback");

  // Bare `tutrex update` now reports up-to-date against the same server
  // (running binary is still the repo build; latest == LATEST > current
  // would offer an update, so assert the check-only detail instead).
  const bareCheck = await runCliAsync(["update", "--check", "--repo", "test/repo"], { env });
  assert.equal(bareCheck.status, 0, bareCheck.stdout + bareCheck.stderr);
  assert.match(bareCheck.stdout, /Latest release: v9\.9\.9/);

  // Rollback reactivates the previous version.
  assert.equal(runCli(["update", "--rollback"], { env }).status, 0);
  assert.match(runLauncher(launcher).stdout, new RegExp(pkgVersion.replace(/\./g, "\\.")));
  record = JSON.parse(fs.readFileSync(path.join(root, "installation.json"), "utf8"));
  assert.equal(record.currentVersion, pkgVersion);
});
