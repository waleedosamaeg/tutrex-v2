import { test } from "node:test";
import assert from "node:assert/strict";
import { runCli, makeProject, runIn } from "./helpers.mjs";

test("tutrex --help lists core commands", () => {
  const res = runCli(["--help"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /tutrex init/);
  assert.match(res.stdout, /sessions locks/);
  assert.match(res.stdout, /Exit codes/);
});

test("tutrex --version prints a version", () => {
  const res = runCli(["--version"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout.trim(), /^tutrex \d+\.\d+\.\d+/);
});

test("unknown command exits 2 with usage guidance", () => {
  const res = runCli(["frobnicate"]);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /unknown command/);
});

test("doctor --json reports platform checks", () => {
  const res = runCli(["doctor", "--json"]);
  assert.equal(res.status, 0, res.stderr);
  const data = JSON.parse(res.stdout);
  assert.ok(data.platform.os);
  assert.ok(["x64", "arm64", "ia32", "unknown"].includes(data.platform.arch));
  assert.ok(Array.isArray(data.checks) && data.checks.length >= 5);
  assert.ok("opencode" in data.platform);
});

test("scope check denied exits 3 inside a workspace", (t) => {
  const project = makeProject(t);
  const res = runIn(project, ["scope", "check", "example.com"]);
  assert.equal(res.status, 3, res.stdout + res.stderr);
  assert.match(res.stdout, /NOT AUTHORIZED/);
});
