#!/usr/bin/env node
/**
 * Node.js Single Executable Application (SEA) spike — NON-BLOCKING.
 * Verifies on THIS platform with the CURRENT node binary:
 *   1. SEA blob build + postject injection produces a runnable executable.
 *   2. node:sqlite works inside the SEA.
 *   3. Embedded assets load via node:sea getAsset (templates use case).
 * A GO requires all three on this platform; full promotion would require the
 * same on every advertised platform (CI). The release-archive distribution
 * remains primary regardless of the outcome.
 */
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(ROOT, "dist-release");
fs.mkdirSync(outDir, { recursive: true });

const work = fs.mkdtempSync(path.join(os.tmpdir(), "tutrex-sea-"));
const isWin = process.platform === "win32";
const exeName = isWin ? "tutrex-sea-spike.exe" : "tutrex-sea-spike";
const result = {
  platform: `${process.platform}-${process.arch}`,
  nodeVersion: process.versions.node,
  checks: {},
  verdict: "NO-GO",
  notes: [],
};

try {
  // SEA V8 code cache requires a CommonJS entry (ESM entries fail blob
  // generation) — itself a key spike finding for this ESM application.
  const entry = path.join(work, "entry.cjs");
  fs.writeFileSync(entry, [
    "const { DatabaseSync } = require('node:sqlite');",
    "const { getAsset, isSea } = require('node:sea');",
    "const fs = require('node:fs');",
    "const os = require('node:os');",
    "const path = require('node:path');",
    "const db = new DatabaseSync(path.join(os.tmpdir(), 'sea-spike.db'));",
    "db.exec('CREATE TABLE IF NOT EXISTS t (x INTEGER)');",
    "db.prepare('INSERT INTO t VALUES (42)').run();",
    "const n = db.prepare('SELECT COUNT(*) AS c FROM t').get().c;",
    "db.close();",
    "let asset = '';",
    "if (isSea()) { try { asset = getAsset('spike-data.txt', 'utf8'); } catch { asset = getAsset('spike-data.txt').toString('utf8'); } }",
    "console.log(JSON.stringify({ isSea: isSea(), rows: n, asset: asset.trim() }));",
    "",
  ].join("\n"));
  fs.writeFileSync(path.join(work, "spike-data.txt"), "tutrex-sea-asset-ok");
  const seaConfig = path.join(work, "sea-config.json");
  fs.writeFileSync(seaConfig, JSON.stringify({
    main: entry,
    output: path.join(work, "sea.blob"),
    disableExperimentalSEAWarning: true,
    assets: { "spike-data.txt": path.join(work, "spike-data.txt") },
    useSnapshot: false,
    useCodeCache: true,
  }, null, 2));

  let res = spawnSync(process.execPath, ["--experimental-sea-config", seaConfig], { cwd: work, encoding: "utf8", timeout: 180000 });
  result.checks.blobBuild = res.status === 0;
  if (res.status !== 0) result.notes.push(`blob build failed (exit ${res.status}): ${(res.stderr || res.stdout || "").slice(0, 400)}`);

  if (result.checks.blobBuild) {
    const exeOut = path.join(work, exeName);
    fs.copyFileSync(process.execPath, exeOut);
    // Invoke postject's JS entry directly with node (npm .cmd shims cannot be
    // spawned reliably across platforms; direct node invocation is exact).
    const npxCache = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "npm-cache", "_npx");
    let postjectCli = null;
    try {
      for (const dir of fs.readdirSync(npxCache, { withFileTypes: true })) {
        const candidate = path.join(npxCache, dir.name, "node_modules", "postject", "dist", "cli.js");
        if (fs.existsSync(candidate)) { postjectCli = candidate; break; }
      }
    } catch {}
    if (!postjectCli) {
      // Populate the npx cache once via npm exec (interactive shell handles quoting).
      spawnSync("npm", ["exec", "--yes", "postject", "--", "--help"], { cwd: work, encoding: "utf8", timeout: 600000, shell: isWin });
      try {
        for (const dir of fs.readdirSync(npxCache, { withFileTypes: true })) {
          const candidate = path.join(npxCache, dir.name, "node_modules", "postject", "dist", "cli.js");
          if (fs.existsSync(candidate)) { postjectCli = candidate; break; }
        }
      } catch {}
    }
    if (postjectCli) {
      res = spawnSync(process.execPath, [postjectCli, exeOut, "NODE_SEA_BLOB", path.join(work, "sea.blob"), "--sentinel-fuse", "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2"], {
        cwd: work, encoding: "utf8", timeout: 600000, shell: false,
      });
    } else {
      res = { status: 1, stdout: "", stderr: "postject CLI not found in npm cache" };
    }
    result.checks.postject = res.status === 0;
    if (res.status !== 0) result.notes.push(`postject failed (exit ${res.status}): ${(res.stderr || res.stdout || "").slice(0, 500)}`);
  }

  if (result.checks.postject) {
    const exeOut = path.join(work, exeName);
    const run = spawnSync(exeOut, [], { encoding: "utf8", timeout: 120000, shell: false });
    result.checks.runsStandalone = run.status === 0;
    try {
      const parsed = JSON.parse(run.stdout.trim());
      result.checks.sqliteWorks = parsed.rows >= 1;
      result.checks.assetWorks = parsed.asset === "tutrex-sea-asset-ok";
      result.checks.isSea = parsed.isSea === true;
    } catch {
      result.notes.push(`SEA output not JSON: ${(run.stdout || "").slice(0, 300)} stderr=${(run.stderr || "").slice(0, 300)}`);
    }
  }
} catch (e) {
  result.notes.push(`spike error: ${e.message}`);
} finally {
  try { fs.rmSync(work, { recursive: true, force: true }); } catch {}
  try { fs.rmSync(path.join(os.tmpdir(), "sea-spike.db"), { force: true }); } catch {}
}

result.verdict = result.checks.blobBuild && result.checks.postject && result.checks.runsStandalone && result.checks.sqliteWorks && result.checks.assetWorks
  ? "GO (this platform only; promotion requires per-platform CI proof)"
  : "NO-GO (archive distribution remains primary)";
fs.writeFileSync(path.join(outDir, "sea-spike-result.json"), JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result, null, 2));
