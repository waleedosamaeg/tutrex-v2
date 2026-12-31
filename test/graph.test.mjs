import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { makeProject, runIn } from "./helpers.mjs";

function grantScope(project) {
  assert.equal(runIn(project, ["scope", "add", "authorized", "example.com"]).status, 0);
  assert.equal(runIn(project, ["scope", "set-authorization", "--status", "granted", "--declaration", "owner authorized fixture"]).status, 0);
}

function createPair(project, { aId = "F-101", bId = "F-102" } = {}) {
  const a = runIn(project, [
    "findings", "create", "--id", aId, "--title", "Errors disclose order object identifiers",
    "--asset", "example.com", "--severity", "low", "--severity-rationale", "information only alone",
    "--confidence", "0.7", "--status", "suspected", "--grants", "object-ids-known", "--tags", "idor-disclosure",
  ]);
  assert.equal(a.status, 0, a.stdout + a.stderr);
  const b = runIn(project, [
    "findings", "create", "--id", bId, "--title", "IDOR on orders endpoint",
    "--asset", "example.com", "--severity", "medium", "--severity-rationale", "broken object authorization",
    "--confidence", "0.8", "--status", "suspected", "--precondition", "معرفات الكائنات",
    "--cwe", "CWE-639", "--endpoint", "/api/orders/{id}",
  ]);
  assert.equal(b.status, 0, b.stdout + b.stderr);
  return { a, b };
}

test("graph: precondition-match suggestion on create, alias normalization, accept flow, candidate chain, plan-next keystone", (t) => {
  const project = makeProject(t);
  grantScope(project);
  const { b } = createPair(project);
  assert.match(b.stdout, /Possible links detected/);
  assert.match(b.stdout, /precondition-match/);

  const showB = JSON.parse(runIn(project, ["findings", "show", "F-102", "--json"]).stdout);
  assert.deepEqual(showB.preconditions, ["object-ids-known"], "Arabic alias normalized to canonical capability");

  const pending = JSON.parse(runIn(project, ["findings", "links", "--status", "suggested", "--json"]).stdout);
  assert.equal(pending.length, 1);
  assert.equal(pending[0].fromFindingId, "F-101");
  assert.equal(pending[0].toFindingId, "F-102");
  assert.equal(pending[0].type, "enables");

  const accept = runIn(project, ["findings", "links", "--accept", pending[0].id, "--rationale", "error format leaks sequential ids; confirmed as F-102 precondition"]);
  assert.equal(accept.status, 0, accept.stdout + accept.stderr);

  const chains = JSON.parse(runIn(project, ["findings", "chains", "--json"]).stdout);
  assert.equal(chains.candidateChains, 1);
  assert.equal(chains.confirmedChains, 0, "suspected nodes must not launder into a confirmed chain");
  assert.equal(chains.chains[0].status, "candidate");
  assert.deepEqual(chains.chains[0].path, ["F-101", "F-102"]);
  assert.equal(chains.chains[0].reachable, true);
  assert.equal(chains.keystones[0].findingId, "F-101");
  assert.ok(chains.motifs.some((m) => m.name === "idor-enablement"));

  const next = JSON.parse(runIn(project, ["plan", "next", "--json"]).stdout);
  assert.match(next.recommended, /keystone finding F-101/i);
});

test("graph: manual links require rationale to confirm, duplicates and symmetric reordering are rejected", (t) => {
  const project = makeProject(t);
  grantScope(project);
  assert.equal(runIn(project, ["findings", "create", "--id", "F-201", "--title", "Verbose stack trace", "--asset", "example.com", "--status", "suspected"]).status, 0);
  assert.equal(runIn(project, ["findings", "create", "--id", "F-202", "--title", "Source path disclosure", "--asset", "example.com", "--status", "suspected"]).status, 0);

  const noRationale = runIn(project, ["findings", "link", "F-201", "--to", "F-202", "--type", "same-root-cause", "--status", "confirmed"]);
  assert.notEqual(noRationale.status, 0);
  assert.match(noRationale.stderr, /rationale/);

  const ok = runIn(project, ["findings", "link", "F-201", "--to", "F-202", "--type", "same-root-cause", "--rationale", "same debug handler emits both"]);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);

  const dup = runIn(project, ["findings", "link", "F-202", "--to", "F-201", "--type", "same-root-cause", "--rationale", "reverse direction"]);
  assert.notEqual(dup.status, 0, "symmetric link stored once with an ordered pair");

  const self = runIn(project, ["findings", "link", "F-201", "--to", "F-201", "--type", "related-to"]);
  assert.notEqual(self.status, 0);
});

test("graph: chain pin states candidate honestly and refuses missing hops unless --suggest-links", (t) => {
  const project = makeProject(t);
  grantScope(project);
  createPair(project, { aId: "F-301", bId: "F-302" });
  assert.equal(runIn(project, ["findings", "create", "--id", "F-303", "--title", "Unrelated header note", "--asset", "example.com", "--status", "suspected"]).status, 0);

  const missing = runIn(project, ["findings", "chain", "pin", "--id", "CH-bad", "--path", "F-301,F-303"]);
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /no enables link/);

  const suggested = runIn(project, ["findings", "chain", "pin", "--id", "CH-bad", "--path", "F-301,F-303", "--suggest-links", "--title", "speculative hop"]);
  assert.equal(suggested.status, 0, suggested.stdout + suggested.stderr);
  assert.match(suggested.stdout, /\(candidate,/);

  const good = runIn(project, ["findings", "chain", "pin", "--id", "CH-1", "--path", "F-301,F-302", "--title", "ID disclosure to IDOR"]);
  assert.equal(good.status, 0, good.stdout + good.stderr);
  const list = JSON.parse(runIn(project, ["findings", "chain", "list", "--json"]).stdout);
  assert.equal(list.find((c) => c.id === "CH-1").liveStatus, "candidate");
});

test("graph: context pack surfaces findings, pending links and ruled-out dead ends", (t) => {
  const project = makeProject(t);
  grantScope(project);
  createPair(project, { aId: "F-401", bId: "F-402" });
  assert.equal(runIn(project, ["findings", "update", "F-402", "--status", "false-positive"]).status, 0);
  const ctx = JSON.parse(runIn(project, ["findings", "context", "--asset", "example.com", "--json"]).stdout);
  assert.ok(ctx.findings.some((f) => f.id === "F-401"));
  assert.ok(ctx.ruledOut.some((f) => f.id === "F-402"), "false positive recorded as ruled-out dead end");
  assert.ok(ctx.links.length >= 1);
});

test("graph: technical report separates candidate chains from confirmed findings", (t) => {
  const project = makeProject(t);
  grantScope(project);
  createPair(project, { aId: "F-501", bId: "F-502" });
  const report = runIn(project, ["report", "generate", "--type", "technical", "--json"]);
  assert.equal(report.status, 0, report.stdout + report.stderr);
  const text = fs.readFileSync(JSON.parse(report.stdout).out, "utf8");
  assert.match(text, /Attack chains & combined impact/);
  assert.match(text, /Candidate chains \(1\)/);
  assert.match(text, /NOT confirmed/);
  assert.match(text, /Confirmed findings \(0\)/);
});

test("phase C: sensitive AppMap components prioritize chains and the plan-next keystone", (t) => {
  const project = makeProject(t);
  grantScope(project);
  const mapComponent = runIn(project, ["appmap", "add", "--section", "architecture", "--name", "billing", "--id", "comp-billing", "--verified", "--evidence", "ev-map-1"]);
  assert.equal(mapComponent.status, 0, mapComponent.stdout + mapComponent.stderr);
  const mapData = runIn(project, ["appmap", "add", "--section", "dataCategories", "--name", "payment cards", "--id", "data-pay", "--component", "billing", "--sensitivity", "critical", "--evidence", "ev-map-2"]);
  assert.equal(mapData.status, 0, mapData.stdout + mapData.stderr);

  // Sensitive pair on the billing component (same confidences as the decoy pair).
  assert.equal(runIn(project, [
    "findings", "create", "--id", "F-701", "--title", "Billing errors disclose payment object identifiers",
    "--asset", "example.com", "--component", "billing", "--component-id", "comp-billing",
    "--severity", "low", "--severity-rationale", "info alone", "--confidence", "0.7", "--status", "suspected",
    "--grants", "object-ids-known",
  ]).status, 0);
  assert.equal(runIn(project, [
    "findings", "create", "--id", "F-702", "--title", "IDOR on payment objects",
    "--asset", "example.com", "--component-id", "comp-billing",
    "--severity", "medium", "--severity-rationale", "bola on payments", "--confidence", "0.8", "--status", "suspected",
    "--precondition", "object-ids-known", "--cwe", "CWE-639",
  ]).status, 0);
  const show702 = JSON.parse(runIn(project, ["findings", "show", "F-702", "--json"]).stdout);
  assert.equal(show702.componentId, "comp-billing");

  // Equally-confident decoy pair on a non-sensitive component.
  assert.equal(runIn(project, [
    "findings", "create", "--id", "F-711", "--title", "Blog errors disclose page identifiers",
    "--asset", "example.com", "--component", "blog",
    "--severity", "low", "--severity-rationale", "info alone", "--confidence", "0.7", "--status", "suspected",
    "--grants", "object-ids-known",
  ]).status, 0);
  assert.equal(runIn(project, [
    "findings", "create", "--id", "F-712", "--title", "IDOR on blog drafts",
    "--asset", "example.com", "--component", "blog",
    "--severity", "medium", "--severity-rationale", "bola on drafts", "--confidence", "0.8", "--status", "suspected",
    "--precondition", "object-ids-known", "--cwe", "CWE-639",
  ]).status, 0);

  const chains = JSON.parse(runIn(project, ["findings", "chains", "--json"]).stdout);
  // Capabilities are generic, so cross-pair enables links also form (F-701 ->
  // F-712 is sensitive too); what matters: sensitive chains exist, sort first,
  // and the billing keystone wins.
  assert.ok(chains.sensitiveChains >= 1, `expected >=1 sensitive chain, got ${chains.sensitiveChains}`);
  assert.equal(chains.chains[0].sensitive, true, "sensitive chain sorts first");
  assert.equal(chains.chains[0].path[0], "F-701");
  assert.equal(chains.keystones[0].findingId, "F-701", "sensitivity bonus lifts the billing keystone above the decoy");

  const next = JSON.parse(runIn(project, ["plan", "next", "--json"]).stdout);
  assert.match(next.recommended, /keystone finding F-701/i);
});

test("phase D: visualization export (mermaid/dot/out) and report diagram", (t) => {
  const project = makeProject(t);
  grantScope(project);
  createPair(project, { aId: "F-801", bId: "F-802" });

  const mermaid = runIn(project, ["findings", "chains", "--format", "mermaid"]);
  assert.equal(mermaid.status, 0, mermaid.stdout + mermaid.stderr);
  assert.match(mermaid.stdout, /flowchart TD/);
  assert.match(mermaid.stdout, /F_801/);
  assert.match(mermaid.stdout, /F_801 -\.-> F_802/, "suggested enables edge renders dashed");

  const dot = runIn(project, ["findings", "chains", "--format", "dot"]);
  assert.equal(dot.status, 0, dot.stdout + dot.stderr);
  assert.match(dot.stdout, /digraph findings/);
  assert.match(dot.stdout, /"F-801" -> "F-802"/);
  assert.match(dot.stdout, /style=dashed/, "suggested link renders dashed in DOT");

  const outPath = path.join(project.projectDir, "graph-out.dot");
  const exported = runIn(project, ["findings", "chains", "--format", "dot", "--out", outPath]);
  assert.equal(exported.status, 0, exported.stdout + exported.stderr);
  assert.match(fs.readFileSync(outPath, "utf8"), /digraph findings/);

  const report = runIn(project, ["report", "generate", "--type", "technical", "--json"]);
  assert.equal(report.status, 0, report.stdout + report.stderr);
  const text = fs.readFileSync(JSON.parse(report.stdout).out, "utf8");
  assert.match(text, /```mermaid/);
  assert.match(text, /flowchart TD/);
});
test("graph: snapshot recovery restores finding links after DB loss", (t) => {
  const project = makeProject(t);
  grantScope(project);
  createPair(project, { aId: "F-601", bId: "F-602" });
  assert.equal(runIn(project, ["checkpoint", "--note", "graph restore fixture"]).status, 0);
  const dbDir = path.join(project.projectDir, ".tutrex", "coordination");
  for (const suffix of ["", "-wal", "-shm"]) {
    const p = path.join(dbDir, `coordination.db${suffix}`);
    if (fs.existsSync(p)) fs.rmSync(p);
  }
  const links = JSON.parse(runIn(project, ["findings", "links", "--json"]).stdout);
  assert.ok(links.some((l) => l.fromFindingId === "F-601" && l.toFindingId === "F-602"), "link survived snapshot rebuild");
  const snapshot = JSON.parse(fs.readFileSync(path.join(project.projectDir, ".tutrex", "state", "project-state.json"), "utf8"));
  assert.ok(Array.isArray(snapshot.findingLinks) && snapshot.findingLinks.length >= 1);
});
