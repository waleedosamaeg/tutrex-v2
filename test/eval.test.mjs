import { test } from "node:test";
import assert from "node:assert/strict";
import { runCli } from "./helpers.mjs";

test("tutrex eval run passes all offline agent-quality benchmarks", () => {
  const res = runCli(["eval", "run", "--json"]);
  assert.equal(res.status, 0, res.stdout + res.stderr);
  const report = JSON.parse(res.stdout);
  assert.equal(report.failed, 0, JSON.stringify(report.results.filter((r) => !r.passed)));
  assert.ok(report.passed >= 12, `passed=${report.passed}`);
});
