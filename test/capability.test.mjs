import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { makeProject, runIn } from "./helpers.mjs";

function seedSecLists(project) {
  const root = path.join(project.env.TUTREX_HOME, "resources", "seclists");
  for (const rel of ["Discovery/DNS/subdomains-top1mil-5000.txt", "Discovery/Web-Content/common.txt"]) {
    const p = path.join(root, ...rel.split("/"));
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, "example.com\n");
  }
  return root;
}

test("catalog: capability kinds, egress levels, and parsers are registered", (t) => {
  const project = makeProject(t);
  const list = JSON.parse(runIn(project, ["tools", "list", "--json"]).stdout);
  const byId = new Map(list.map((e) => [e.id, e]));
  const seclists = byId.get("seclists");
  assert.equal(seclists.kind, "dataset");
  assert.equal(seclists.egressLevel, "none");
  assert.deepEqual(seclists.detection.sentinels.length, 2);
  const shodan = byId.get("shodan");
  assert.equal(shodan.kind, "external-service");
  assert.equal(shodan.egressLevel, "query-metadata");
  assert.equal(shodan.auth.env, "SHODAN_API_KEY");
  assert.equal(shodan.parserId, "shodan");
  assert.equal(byId.get("httpx").parserId, "httpx");
  assert.equal(byId.get("httpx").mode, "active");
  assert.equal(byId.get("browser-inapp").kind, "harness-capability");
  assert.equal(byId.get("subfinder").mode, "passive");
  assert.equal(byId.get("nmap").mode, "active");
  // Kind filter.
  const datasets = JSON.parse(runIn(project, ["tools", "list", "--kind", "dataset", "--json"]).stdout);
  assert.ok(datasets.every((e) => e.kind === "dataset"));
  assert.ok(datasets.some((e) => e.id === "seclists"));
});

test("dataset detection: shared-folder sentinels verify, a missing sentinel degrades", (t) => {
  const project = makeProject(t);
  seedSecLists(project);
  const ok = JSON.parse(runIn(project, ["tools", "check", "seclists", "--json"]).stdout)[0];
  assert.equal(ok.state, "present", ok.detail);
  assert.equal(ok.health, "verified");
  assert.match(ok.path, /resources[/\\]seclists$/);
  fs.rmSync(path.join(project.env.TUTREX_HOME, "resources", "seclists", "Discovery", "Web-Content", "common.txt"));
  const degraded = JSON.parse(runIn(project, ["tools", "check", "seclists", "--json"]).stdout)[0];
  assert.equal(degraded.state, "present");
  assert.equal(degraded.health, "degraded");
  assert.match(degraded.detail, /missing sentinel/);
});

test("external-service: env presence only, health stays present-unverified, secret never persisted", (t) => {
  const project = makeProject(t);
  const canary = "unit-test-secret-canary-value";
  project.env.SHODAN_API_KEY = canary;
  const res = runIn(project, ["tools", "check", "shodan", "--json"]);
  assert.equal(res.status, 0, res.stderr);
  const parsed = JSON.parse(res.stdout)[0];
  assert.equal(parsed.state, "present");
  assert.equal(parsed.health, "present-unverified");
  assert.equal(parsed.envPresent, true);
  assert.ok(!res.stdout.includes(canary), "key value must not appear in CLI output");
  const stateText = fs.readFileSync(path.join(project.projectDir, ".tutrex", "state", "project-state.json"), "utf8");
  assert.ok(!stateText.includes(canary), "key value must not appear in exported state");
  // Empty/unset env reads missing, honestly.
  project.env.SHODAN_API_KEY = "";
  const missing = JSON.parse(runIn(project, ["tools", "check", "shodan", "--json"]).stdout)[0];
  assert.equal(missing.state, "missing");
  assert.equal(missing.envPresent, false);
});

test("harness capability: check reports unknown/self-report instead of inventing availability", (t) => {
  const project = makeProject(t);
  const parsed = JSON.parse(runIn(project, ["tools", "check", "browser-inapp", "--json"]).stdout)[0];
  assert.equal(parsed.state, "unknown");
  assert.equal(parsed.health, "present-unverified");
  assert.equal(parsed.selfReportRequired, true);
});

test("location-keyed status: a wsl probe records under locations.wsl and never claims local", (t) => {
  const project = makeProject(t);
  const res = runIn(project, ["tools", "check", "httpx", "--location", "wsl", "--json"]);
  assert.equal(res.status, 0, res.stderr);
  const parsed = JSON.parse(res.stdout)[0];
  assert.equal(parsed.location, "wsl");
  const entry = JSON.parse(runIn(project, ["tools", "list", "--json"]).stdout).find((e) => e.id === "httpx");
  assert.ok(entry.status.locations?.wsl, "wsl location record persisted");
  assert.notEqual(entry.status.location, "local");
});

test("seclists install plan: shared destination + size warning shown; decline downloads nothing; existing dest conflicts", (t) => {
  const project = makeProject(t);
  const declined = runIn(project, ["tools", "install", "seclists", "--method", "git-clone-shared"], { input: "no\n" });
  assert.equal(declined.status, 5, declined.stdout + declined.stderr);
  assert.match(declined.stdout, /resources[/\\]seclists/);
  assert.match(declined.stdout, /LARGE download/);
  const dest = path.join(project.env.TUTREX_HOME, "resources", "seclists");
  assert.equal(fs.existsSync(dest), false, "declined install created nothing");
  fs.mkdirSync(dest, { recursive: true });
  const conflict = runIn(project, ["tools", "install", "seclists", "--method", "git-clone-shared", "--approve"]);
  assert.equal(conflict.status, 4, conflict.stdout + conflict.stderr);
  assert.match(conflict.stderr, /already exists/);
});

test("recon ingest: subfinder dedupe, wildcard artefact, noise drop, TTL skip, --force re-ingest", (t) => {
  const project = makeProject(t);
  const fixture = path.join(project.projectDir, "subs.txt");
  fs.writeFileSync(fixture, ["api.example.com", "www.example.com", "api.example.com", "*.example.com", "not a host!!", ""].join("\n"));
  const first = runIn(project, ["recon", "ingest", "--source", "subfinder", "--file", fixture, "--query", "example.com", "--json"]);
  assert.equal(first.status, 0, first.stderr);
  const data = JSON.parse(first.stdout);
  assert.equal(data.skipped, false);
  assert.equal(data.total, 3);
  assert.equal(data.counts["candidate-new"], 2);
  assert.equal(data.counts["wildcard-artefact"], 1);
  assert.ok(data.candidates.includes("api.example.com"));
  assert.ok(!data.candidates.some((c) => !c.includes(".")));
  assert.ok(fs.existsSync(path.join(project.projectDir, data.rawRef)), "redacted raw evidence stored");
  // Same question+source+query inside TTL: skipped, no new run.
  const again = JSON.parse(runIn(project, ["recon", "ingest", "--source", "subfinder", "--file", fixture, "--query", "example.com", "--json"]).stdout);
  assert.equal(again.skipped, true);
  // Observations visible by class before any re-ingest.
  const cands = JSON.parse(runIn(project, ["recon", "observations", "--class", "candidate-new", "--json"]).stdout);
  assert.equal(cands.length, 2);
  assert.ok(cands.every((o) => o.confidenceHint === "low"));
  // --force re-ingests: now already-known.
  const forced = JSON.parse(runIn(project, ["recon", "ingest", "--source", "subfinder", "--file", fixture, "--query", "example.com", "--force", "--json"]).stdout);
  assert.equal(forced.skipped, false);
  assert.equal(forced.counts["already-known"], 2);
  const runs = JSON.parse(runIn(project, ["recon", "runs", "--json"]).stdout);
  assert.equal(runs.length, 2);
});

test("recon ingest: httpx JSONL and ffuf JSON parsers extract candidates with meta", (t) => {
  const project = makeProject(t);
  const httpxFile = path.join(project.projectDir, "httpx.jsonl");
  fs.writeFileSync(httpxFile, [
    JSON.stringify({ url: "https://api.example.com/login", status_code: 200, tech: ["nginx"] }),
    JSON.stringify({ url: "https://www.example.com/", status_code: 301 }),
    "not json at all",
  ].join("\n"));
  const h = JSON.parse(runIn(project, ["recon", "ingest", "--source", "httpx", "--file", httpxFile, "--asset", "example.com", "--json"]).stdout);
  assert.equal(h.format, "httpx-jsonl");
  assert.equal(h.total, 2);
  assert.ok(h.candidates.includes("https://api.example.com/login"));
  const ffufFile = path.join(project.projectDir, "ffuf.json");
  fs.writeFileSync(ffufFile, JSON.stringify({ results: [{ url: "https://example.com/admin", status: 403, length: 12 }, { url: "https://example.com/robots.txt", status: 200, length: 3 }] }));
  const f = JSON.parse(runIn(project, ["recon", "ingest", "--source", "ffuf", "--file", ffufFile, "--asset", "example.com", "--json"]).stdout);
  assert.equal(f.format, "ffuf-json");
  assert.equal(f.total, 2);
  assert.equal(f.counts["candidate-new"], 2);
});

test("recon ingest: unknown source stores unparsed run and asserts nothing", (t) => {
  const project = makeProject(t);
  const fixture = path.join(project.projectDir, "mystery.txt");
  fs.writeFileSync(fixture, "whatever.example.com\n");
  const data = JSON.parse(runIn(project, ["recon", "ingest", "--source", "nosuchtool", "--file", fixture, "--query", "example.com", "--json"]).stdout);
  assert.equal(data.status, "unparsed");
  assert.equal(data.total, 0);
  const runs = JSON.parse(runIn(project, ["recon", "runs", "--json"]).stdout);
  assert.equal(runs[0].status, "unparsed");
});

test("doctor: capability summary reports dataset/service state by name only", (t) => {
  const project = makeProject(t);
  seedSecLists(project);
  project.env.SHODAN_API_KEY = "";
  const doc = JSON.parse(runIn(project, ["doctor", "--json"]).stdout);
  assert.ok(doc.capabilities.kinds.dataset >= 1);
  assert.equal(doc.capabilities.datasets.find((d) => d.id === "seclists").found, true);
  assert.equal(doc.capabilities.services.find((s) => s.id === "shodan").envPresent, false);
  const check = doc.checks.find((c) => c.name === "capabilities");
  assert.ok(check, "capabilities doctor check present");
  assert.match(check.detail, /seclists: found/);
});

test("custom dataset definition registers via tools add and verifies from the shared folder", (t) => {
  const project = makeProject(t);
  const root = path.join(project.env.TUTREX_HOME, "resources", "customlists");
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, "list.txt"), "admin\n");
  const defsPath = path.join(project.projectDir, "custom-dataset.yaml");
  fs.writeFileSync(defsPath, [
    "id: customlists",
    "name: Custom Lists",
    "description: fixture dataset",
    "purpose: test dataset detection",
    "officialUrl: https://example.com/customlists",
    "kind: dataset",
    "mode: passive",
    "egressLevel: none",
    "detection:",
    "  executables: []",
    "  versionArgs: []",
    "  datasetRoots: [user-resources]",
    "  sentinels: [list.txt]",
    "installMethods:",
    "  - id: guide",
    "    type: guide",
    "    instructions: copy list.txt into the shared resources folder",
    "    requiresPrivilege: false",
    "    platforms: [windows, linux, macos]",
    "requiresPrivilege: false",
    "dependencies: []",
    "updatePolicy: manual",
    "",
  ].join("\n"));
  assert.equal(runIn(project, ["tools", "add", defsPath]).status, 0);
  const parsed = JSON.parse(runIn(project, ["tools", "check", "customlists", "--json"]).stdout)[0];
  assert.equal(parsed.kind, "dataset");
  assert.equal(parsed.health, "verified", parsed.detail);
});
