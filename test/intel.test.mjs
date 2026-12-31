import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { makeProject, runIn } from "./helpers.mjs";

function grantScope(project) {
  assert.equal(runIn(project, ["scope", "add", "authorized", "example.com"]).status, 0);
  const res = runIn(project, ["scope", "set-authorization", "--status", "granted", "--declaration", "owner authorized fixture"]);
  assert.equal(res.status, 0, res.stderr);
}

test("finding lifecycle: suspected → gate → validated → confirmed", (t) => {
  const project = makeProject(t);
  grantScope(project);
  const create = runIn(project, [
    "findings", "create", "--id", "F-1", "--title", "Missing security header",
    "--asset", "example.com", "--description", "header absent on responses",
    "--impact", "clickjacking exposure", "--severity", "low",
    "--severity-rationale", "defense in depth, low direct impact",
    "--confidence", "0.9", "--status", "suspected",
    "--evidence", "ev-header-1", "--reproduction", "curl -sI https://example.com",
    "--remediation", "Add X-Frame-Options header",
  ]);
  assert.equal(create.status, 0, create.stdout + create.stderr);
  const validate = runIn(project, ["findings", "validate", "F-1", "--promote", "--json"]);
  assert.equal(validate.status, 0, validate.stdout + validate.stderr);
  const v = JSON.parse(validate.stdout);
  assert.equal(v.gate.passed, true);
  const show = JSON.parse(runIn(project, ["findings", "show", "F-1", "--json"]).stdout);
  assert.equal(show.status, "validated");
  const confirm = runIn(project, ["findings", "update", "F-1", "--status", "confirmed"]);
  assert.equal(confirm.status, 0, confirm.stderr);
});

test("evidence gate blocks confirmation of unevidenced and out-of-scope findings", (t) => {
  const project = makeProject(t);
  grantScope(project);
  assert.equal(runIn(project, [
    "findings", "create", "--id", "F-bad", "--title", "Scanner said so",
    "--asset", "example.com", "--status", "suspected",
  ]).status, 0);
  const validate = runIn(project, ["findings", "validate", "F-bad", "--json"]);
  assert.equal(validate.status, 1);
  const v = JSON.parse(validate.stdout);
  assert.equal(v.gate.passed, false);
  assert.ok(v.gate.missing.length >= 2);
  const confirm = runIn(project, ["findings", "update", "F-bad", "--status", "confirmed"]);
  assert.notEqual(confirm.status, 0);
  assert.match(confirm.stderr, /evidence gate/);
  // Out-of-scope asset cannot pass even with evidence.
  assert.equal(runIn(project, [
    "findings", "create", "--id", "F-oos", "--title", "Out of scope thing",
    "--asset", "evil.example.net", "--impact", "x", "--severity", "high",
    "--severity-rationale", "y", "--confidence", "0.9",
    "--evidence", "ev-1", "--reproduction", "step", "--remediation", "fix",
  ]).status, 0);
  const v2 = JSON.parse(runIn(project, ["findings", "validate", "F-oos", "--json"]).stdout);
  assert.equal(v2.gate.passed, false);
  assert.ok(v2.gate.missing.includes("scope"));
});

test("gate cannot be laundered: validated also requires gate, --skip-gate rejected, appmap --verified needs evidence", (t) => {
  const project = makeProject(t);
  grantScope(project);
  // Direct create as validated without evidence must fail (no laundering path).
  const direct = runIn(project, [
    "findings", "create", "--id", "F-launder", "--title", "Scanner said so",
    "--asset", "example.com", "--status", "validated",
  ]);
  assert.notEqual(direct.status, 0);
  assert.match(direct.stderr, /evidence gate/);
  // Update to validated must also pass the gate.
  assert.equal(runIn(project, [
    "findings", "create", "--id", "F-sus", "--title", "Maybe thing",
    "--asset", "example.com", "--status", "suspected",
  ]).status, 0);
  const upd = runIn(project, ["findings", "update", "F-sus", "--status", "validated"]);
  assert.notEqual(upd.status, 0);
  assert.match(upd.stderr, /evidence gate/);
  // The old bypass flag is gone.
  const skip = runIn(project, ["findings", "update", "F-sus", "--status", "confirmed", "--skip-gate"]);
  assert.notEqual(skip.status, 0);
  assert.match(skip.stderr, /skip-gate/);
  // AppMap verified facts need evidence refs.
  const noEv = runIn(project, ["appmap", "add", "--section", "technologies", "--name", "nginx", "--verified"]);
  assert.notEqual(noEv.status, 0);
  assert.match(noEv.stderr, /--evidence/);
  assert.equal(runIn(project, ["appmap", "add", "--section", "technologies", "--name", "nginx", "--verified", "--evidence", "ev-1"]).status, 0);
});

test("hypotheses: priority ordering and evidence-gated confirmation", (t) => {
  const project = makeProject(t);
  assert.equal(runIn(project, [
    "hypotheses", "create", "--id", "H-low", "--description", "minor header issue",
    "--confidence", "0.2", "--impact", "1", "--likelihood", "1", "--cost", "5",
  ]).status, 0);
  assert.equal(runIn(project, [
    "hypotheses", "create", "--id", "H-high", "--description", "broken object authorization on API",
    "--component", "api-orders", "--property", "authorization", "--rationale", "role map shows gap",
    "--confidence", "0.9", "--impact", "5", "--likelihood", "4", "--cost", "1",
  ]).status, 0);
  const list = JSON.parse(runIn(project, ["hypotheses", "list", "--json"]).stdout);
  assert.equal(list[0].id, "H-high", "highest priority first");
  const confirmNoEv = runIn(project, ["hypotheses", "update", "H-high", "--status", "confirmed"]);
  assert.notEqual(confirmNoEv.status, 0);
  assert.equal(runIn(project, ["hypotheses", "update", "H-high", "--status", "confirmed", "--evidence", "ev-123", "--assessment", "confirmed via two accounts"]).status, 0);
});

test("coverage: seeded domains, not-applicable requires a reason", (t) => {
  const project = makeProject(t);
  const list = JSON.parse(runIn(project, ["coverage", "list", "--json"]).stdout);
  assert.ok(list.domains.length >= 10);
  assert.ok(list.domains.every((d) => d.status === "not-reviewed"));
  const bad = runIn(project, ["coverage", "set", "api-security", "--status", "not-applicable"]);
  assert.notEqual(bad.status, 0);
  assert.equal(runIn(project, ["coverage", "set", "api-security", "--status", "not-applicable", "--reason", "no API surface in fixture"]).status, 0);
  assert.equal(runIn(project, ["coverage", "set", "authentication", "--status", "planned", "--remaining-work", "review token handling"]).status, 0);
});

test("application map distinguishes verified facts from inference", (t) => {
  const project = makeProject(t);
  assert.equal(runIn(project, ["appmap", "add", "--section", "technologies", "--name", "nginx", "--verified", "--evidence", "ev-fingerprint-1"]).status, 0);
  assert.equal(runIn(project, ["appmap", "add", "--section", "technologies", "--name", "rails (guessed)"]).status, 0);
  const map = JSON.parse(runIn(project, ["appmap", "show", "--json"]).stdout);
  const techs = map.technologies;
  assert.equal(techs.find((x) => x.name === "nginx").verified, true);
  assert.equal(techs.find((x) => x.name.includes("guessed")).verified, false);
});

test("reports separate confirmed findings from unverified observations and redact secrets", (t) => {
  const project = makeProject(t);
  grantScope(project);
  assert.equal(runIn(project, [
    "findings", "create", "--id", "F-ok", "--title", "Confirmed header issue",
    "--asset", "example.com", "--impact", "minor", "--severity", "low",
    "--severity-rationale", "defense in depth", "--confidence", "0.95",
    "--evidence", "ev-1", "--reproduction", "curl -sI https://example.com",
    "--remediation", "add header", "--description", "contains Bearer topsecretvalue999 must not appear",
  ]).status, 0);
  assert.equal(runIn(project, ["findings", "validate", "F-ok", "--promote"]).status, 0);
  assert.equal(runIn(project, ["findings", "update", "F-ok", "--status", "confirmed"]).status, 0);
  assert.equal(runIn(project, [
    "findings", "create", "--id", "F-maybe", "--title", "Unverified scanner blip",
    "--asset", "example.com", "--status", "suspected",
  ]).status, 0);
  const report = runIn(project, ["report", "generate", "--type", "technical", "--json"]);
  assert.equal(report.status, 0, report.stdout + report.stderr);
  const outPath = JSON.parse(report.stdout).out;
  const text = fs.readFileSync(outPath, "utf8");
  assert.match(text, /Confirmed findings \(1\)/);
  assert.match(text, /Unverified observations \(1\)/);
  assert.ok(!text.includes("topsecretvalue999"), "secret leaked into report");
  const exec = runIn(project, ["report", "generate", "--type", "executive"]);
  assert.equal(exec.status, 0);
});

test("knowledge sources carry provenance and freshness metadata", (t) => {
  const project = makeProject(t);
  const list = JSON.parse(runIn(project, ["knowledge", "list", "--json"]).stdout);
  assert.ok(list.some((s) => s.id === "owasp-wstg"));
  assert.ok(list.every((s) => s.retrievedAt && s.trust));
  assert.equal(runIn(project, [
    "knowledge", "add", "--id", "team-runbook", "--title", "Team Runbook",
    "--publisher", "Example Org", "--url", "https://example.com/runbook",
    "--topic", "operations", "--trust", "user-provided",
  ]).status, 0);
  assert.equal(runIn(project, ["knowledge", "verify", "team-runbook"]).status, 0);
  const after = JSON.parse(runIn(project, ["knowledge", "list", "--json"]).stdout);
  const entry = after.find((s) => s.id === "team-runbook");
  assert.equal(entry.reviewStatus, "reviewed");
  assert.ok(entry.lastVerifiedAt);
});
