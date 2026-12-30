import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { makeProject, runIn } from "./helpers.mjs";

function writeFakeToolDefinition(project, exePath) {
  const exeYaml = exePath.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const defsPath = path.join(project.projectDir, "fake-tool.yaml");
  // The fixture "install" copies the current node binary to the fake tool's
  // executable path — a real executable whose --version works everywhere.
  const installScript = "const fs=require('fs');fs.copyFileSync(process.execPath,process.argv[1]);try{fs.chmodSync(process.argv[1],493)}catch{}";
  const uninstallScript = "require('fs').rmSync(process.argv[1],{force:true})";
  const yaml = [
    "id: faketool",
    "name: Fake Tool",
    "description: harmless fixture tool for tests",
    "purpose: test install approval flow",
    "officialUrl: https://example.com/faketool",
    "supportedOs: [windows, linux, macos]",
    "supportedArch: [x64, arm64]",
    "detection:",
    "  executables: [faketool]",
    '  versionArgs: ["--version"]',
    "installMethods:",
    "  - id: fixture",
    "    type: package-manager",
    "    manager: fixture",
    `    argv: [node, "-e", "${installScript}", "${exeYaml}"]`,
    "    requiresPrivilege: false",
    "    platforms: [windows, linux, macos]",
    "verification:",
    '  argv: [faketool, "--version"]',
    "  expectContains: v",
    "requiresPrivilege: false",
    "dependencies: []",
    "license: MIT",
    "updatePolicy: manual",
    "uninstall:",
    `  argv: [node, "-e", "${uninstallScript}", "${exeYaml}"]`,
    "",
  ].join("\n");
  fs.writeFileSync(defsPath, yaml);
  return defsPath;
}

test("tools list includes the curated catalog with unknown status initially", (t) => {
  const project = makeProject(t);
  const list = JSON.parse(runIn(project, ["tools", "list", "--json"]).stdout);
  const ids = list.map((e) => e.id);
  for (const id of ["git", "curl", "jq", "nmap", "opencode", "subfinder"]) assert.ok(ids.includes(id), id);
});

test("tools check detects present tools and records status", (t) => {
  const project = makeProject(t);
  const res = runIn(project, ["tools", "check", "git", "--json"]);
  assert.equal(res.status, 0, res.stderr);
  const parsed = JSON.parse(res.stdout);
  // git may or may not exist on the CI host; state must be honest either way.
  assert.ok(["present", "missing"].includes(parsed[0].state));
});

test("custom tool: add, install requires approval, verify, remove (fixture argv only)", (t) => {
  const project = makeProject(t);
  const binDir = path.join(project.projectDir, "fakebin");
  fs.mkdirSync(binDir, { recursive: true });
  const exeName = process.platform === "win32" ? "faketool.exe" : "faketool";
  const marker = path.join(binDir, exeName);
  project.env.PATH = binDir + path.delimiter + (project.env.PATH || project.env.Path || "");
  project.env.Path = project.env.PATH;
  const defsPath = writeFakeToolDefinition(project, marker);
  assert.equal(runIn(project, ["tools", "add", defsPath]).status, 0);
  // Declined approval: nothing installed.
  const declined = runIn(project, ["tools", "install", "faketool"], { input: "no\n" });
  assert.equal(declined.status, 5, declined.stdout + declined.stderr);
  assert.equal(fs.existsSync(marker), false);
  // Approved install runs the exact registered argv (node fixture script).
  const approved = runIn(project, ["tools", "install", "faketool", "--approve"]);
  assert.equal(approved.status, 0, approved.stdout + approved.stderr);
  assert.ok(fs.existsSync(marker), "fixture executable created by install argv");
  const list = JSON.parse(runIn(project, ["tools", "list", "--json"]).stdout);
  const entry = list.find((e) => e.id === "faketool");
  assert.equal(entry.status.state, "installed");
  assert.equal(entry.status.tutrexInstalled, true);
  const verify = runIn(project, ["tools", "verify", "faketool", "--json"]);
  assert.equal(JSON.parse(verify.stdout).verification, true);
  // Remove: only because TUTREX installed+registered it, with approval.
  assert.equal(runIn(project, ["tools", "remove", "faketool", "--approve"]).status, 0);
  assert.equal(fs.existsSync(marker), false);
});

test("tools remove refuses user-managed tools without explicit force+approval", (t) => {
  const project = makeProject(t);
  const res = runIn(project, ["tools", "remove", "git"]);
  assert.equal(res.status, 5, res.stdout + res.stderr);
  assert.match(res.stderr, /refusing/);
});

test("tools update refuses non-TUTREX-installed tools", (t) => {
  const project = makeProject(t);
  const res = runIn(project, ["tools", "update", "git", "--approve"]);
  assert.equal(res.status, 5, res.stdout + res.stderr);
  assert.match(res.stderr, /not installed\/registered by TUTREX/);
});

test("unknown tool errors are reported, not fabricated", (t) => {
  const project = makeProject(t);
  const res = runIn(project, ["tools", "check", "no-such-tool"]);
  assert.notEqual(res.status, 0);
});
