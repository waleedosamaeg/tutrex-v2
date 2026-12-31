import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { execFileSync } from "node:child_process";
import { makeProject, runIn, distUrl } from "./helpers.mjs";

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

// ---- Capability Layer Phase B ----

function fakeEntry(id, over = {}) {
  return {
    id, name: id, description: "", purpose: "", officialUrl: "https://example.com",
    supportedOs: ["windows", "linux", "macos"], supportedArch: ["x64"],
    detection: { executables: [id], versionArgs: ["--version"] },
    installMethods: [{ id: "guide", type: "guide", requiresPrivilege: false, platforms: ["windows", "linux", "macos"], instructions: "manual" }],
    requiresPrivilege: false, dependencies: [], updatePolicy: "manual",
    kind: "executable", phases: ["recon"], mode: "passive", auth: { type: "none" }, egressLevel: "none",
    status: { state: "missing", tutrexInstalled: false },
    ...over,
  };
}

test("planner unit: fallback substitution, opt-in precedence, budget block, exclusion", async (t) => {
  const caps = await import(distUrl("capabilities.js"));
  const entries = [
    fakeEntry("subfinder", { status: { state: "missing", tutrexInstalled: false } }),
    fakeEntry("crtsh", { kind: "external-service", auth: { type: "none" }, egressLevel: "query-metadata", status: { state: "present", health: "verified", tutrexInstalled: false } }),
    fakeEntry("wayback-cdx", { kind: "external-service", auth: { type: "none" }, egressLevel: "query-metadata", status: { state: "unknown", tutrexInstalled: false } }),
    fakeEntry("shodan", { kind: "external-service", auth: { type: "api-key", env: "SHODAN_API_KEY" }, egressLevel: "query-metadata", status: { state: "present", health: "present-unverified", tutrexInstalled: false } }),
    fakeEntry("censys", { kind: "external-service", auth: { type: "api-key", env: "CENSYS_API_ID" }, egressLevel: "query-metadata", status: { state: "unknown", tutrexInstalled: false } }),
  ];
  const base = {
    entries, reconRuns: [], authorizedAssets: ["example.com"], profile: "recon-passive",
    platformOs: "linux", primaryPackageManager: "apt", authorizationStatus: "granted",
    budgets: [{ key: "service:shodan:queries", limit: 5, used: 5 }],
  };
  const noOpt = caps.buildCapabilityPlan({ ...base, budgets: [], optedIn: [] });
  const byId = (p) => new Map(p.items.map((i) => [i.id, i]));
  assert.equal(byId(noOpt).get("subfinder").status, "fallback-substituted");
  assert.equal(byId(noOpt).get("crtsh").runnable, true);
  assert.equal(byId(noOpt).get("shodan").status, "needs-optin");
  const withOpt = caps.buildCapabilityPlan({ ...base, optedIn: ["shodan"] });
  assert.equal(byId(withOpt).get("shodan").status, "blocked-budget");
  assert.equal(byId(withOpt).get("shodan").budgetRemaining, 0);
  const excluded = caps.buildCapabilityPlan({ ...base, budgets: base.budgets, optedIn: ["shodan"], exclude: ["crtsh"] });
  assert.equal(byId(excluded).get("crtsh").status, "excluded");
  // Fresh run suppresses the same source+question+query.
  const { sha256 } = await import(distUrl("atomic.js"));
  const hash = sha256(`crtsh\ncert-names\nexample.com`);
  const fresh = caps.buildCapabilityPlan({
    ...base, optedIn: [], budgets: [],
    reconRuns: [{ source: "crtsh", question: "cert-names", queryHash: hash, completedAt: new Date().toISOString(), status: "completed" }],
  });
  assert.equal(byId(fresh).get("crtsh").status, "fresh-skip");
});

test("capabilities optin/optout gate the planner; dry-run consumes no budget", (t) => {
  const project = makeProject(t);
  const declined = runIn(project, ["capabilities", "optin", "shodan"], { input: "no\n" });
  assert.equal(declined.status, 5, declined.stdout + declined.stderr);
  let plan = JSON.parse(runIn(project, ["capabilities", "plan", "--profile", "recon-passive", "--dry-run", "--asset", "example.com", "--json"]).stdout);
  assert.equal(plan.items.find((i) => i.id === "shodan").status, "needs-optin");
  assert.equal(runIn(project, ["capabilities", "optin", "shodan", "--approve"]).status, 0);
  project.env.SHODAN_API_KEY = "test-key-value";
  assert.equal(runIn(project, ["tools", "check", "shodan"]).status, 0);
  assert.equal(runIn(project, ["sessions", "budget", "set", "service:shodan:queries", "1"]).status, 0);
  assert.equal(runIn(project, ["sessions", "budget", "consume", "service:shodan:queries", "1"]).status, 0);
  plan = JSON.parse(runIn(project, ["capabilities", "plan", "--profile", "recon-passive", "--dry-run", "--asset", "example.com", "--json"]).stdout);
  const shodan = plan.items.find((i) => i.id === "shodan");
  assert.equal(shodan.optedIn, true);
  assert.equal(shodan.status, "blocked-budget");
  const budgets = runIn(project, ["sessions", "budget", "list"]).stdout;
  assert.match(budgets, /service:shodan:queries: 1\/1/, "dry-run plan consumed nothing");
  assert.equal(runIn(project, ["capabilities", "optout", "shodan"]).status, 0);
  plan = JSON.parse(runIn(project, ["capabilities", "plan", "--dry-run", "--asset", "example.com", "--json"]).stdout);
  assert.equal(plan.items.find((i) => i.id === "shodan").status, "needs-optin", "latest decision (denied) wins over the earlier opt-in");
});

test("recon ingest Phase B: browser HAR, JS endpoints, corroboration upgrade, shared-infrastructure IPs", (t) => {
  const project = makeProject(t);
  const har = path.join(project.projectDir, "capture.har");
  fs.writeFileSync(har, JSON.stringify({ log: { entries: [{ request: { url: "https://example.com/api/v1/me", method: "GET" }, response: { status: 200 } }] } }));
  const b = JSON.parse(runIn(project, ["recon", "ingest", "--source", "browser", "--file", har, "--query", "example.com", "--json"]).stdout);
  assert.equal(b.format, "browser-har");
  assert.ok(b.candidates.includes("https://example.com/api/v1/me"));
  const jsFile = path.join(project.projectDir, "app.js");
  fs.writeFileSync(jsFile, 'fetch("/api/v2/items"); const g="/graphql"; const s="https://example.com/api/docs/swagger.json";');
  const j = JSON.parse(runIn(project, ["recon", "ingest", "--source", "js", "--file", jsFile, "--query", "example.com", "--json"]).stdout);
  assert.ok(j.candidates.includes("/api/v2/items"));
  assert.ok(j.candidates.includes("/graphql"));
  const runs = JSON.parse(runIn(project, ["recon", "runs", "--source", "js", "--json"]).stdout);
  assert.ok((runs[0].notes ?? []).some((n) => n.includes("swagger")), "swagger presence noted as candidate signal");
  // Corroboration: same host from a second independent source upgrades hint.
  const subs = path.join(project.projectDir, "subs.txt");
  fs.writeFileSync(subs, "api.example.com\n");
  runIn(project, ["recon", "ingest", "--source", "subfinder", "--file", subs, "--query", "example.com"]);
  const crt = path.join(project.projectDir, "crt.json");
  fs.writeFileSync(crt, JSON.stringify([{ name_value: "api.example.com\nwww.example.com" }]));
  runIn(project, ["recon", "ingest", "--source", "crtsh", "--file", crt, "--query", "example.com"]);
  const obs = JSON.parse(runIn(project, ["recon", "observations", "--json"]).stdout);
  const api = obs.find((o) => o.value === "api.example.com");
  assert.deepEqual([...api.sources].sort(), ["crtsh", "subfinder"]);
  assert.equal(api.confidenceHint, "medium");
  const www = obs.find((o) => o.value === "www.example.com");
  assert.equal(www.confidenceHint, "low");
  // Shared-infrastructure: passive-index IPs never imply ownership.
  const sho = path.join(project.projectDir, "shodan.json");
  fs.writeFileSync(sho, JSON.stringify({ matches: [{ ip_str: "203.0.113.9", hostnames: ["shared.example.net"] }] }));
  const s = JSON.parse(runIn(project, ["recon", "ingest", "--source", "shodan", "--file", sho, "--query", "example.com", "--json"]).stdout);
  assert.equal(s.counts["shared-infrastructure"], 1);
});

test("atomic dataset update: clone-verify-swap replaces content and releases the lock", (t) => {
  const project = makeProject(t);
  let gitOk = true;
  try { execFileSync("git", ["--version"], { encoding: "utf8" }); } catch { gitOk = false; }
  if (!gitOk) { t.skip("git not available"); return; }
  const srcDir = path.join(project.projectDir, "src-repo");
  fs.mkdirSync(srcDir, { recursive: true });
  const git = (args) => execFileSync("git", ["-C", srcDir, "-c", "user.email=a@b.c", "-c", "user.name=T", ...args], { encoding: "utf8" });
  fs.writeFileSync(path.join(srcDir, "list.txt"), "v1-admin\n");
  git(["init", "-q"]); git(["add", "."]); git(["commit", "-qm", "v1"]);
  const defsPath = path.join(project.projectDir, "custom-dataset2.yaml");
  const srcYaml = srcDir.replace(/\\/g, "/");
  fs.writeFileSync(defsPath, [
    "id: customlists2",
    "name: Custom Lists 2",
    "description: atomic update fixture dataset",
    "purpose: test atomic updates",
    "officialUrl: https://example.com/customlists2",
    "kind: dataset",
    "mode: passive",
    "egressLevel: none",
    "detection:",
    "  executables: []",
    "  versionArgs: []",
    "  datasetRoots: [user-resources]",
    "  sentinels: [list.txt]",
    "installMethods:",
    "  - id: git-clone-shared",
    "    type: git-clone",
    "    manager: git",
    `    argv: [git, "clone", "--depth", "1", "${srcYaml}", "{userDataRoot}/resources/customlists2"]`,
    "    requiresPrivilege: false",
    "    platforms: [windows, linux, macos]",
    "requiresPrivilege: false",
    "dependencies: [git]",
    "updatePolicy: manual",
    "uninstall:",
    "    instructions: remove the shared folder manually with approval",
    "",
  ].join("\n"));
  assert.equal(runIn(project, ["tools", "add", defsPath]).status, 0);
  const dest = path.join(project.env.TUTREX_HOME, "resources", "customlists2");
  const inst = runIn(project, ["tools", "install", "customlists2", "--approve"]);
  assert.equal(inst.status, 0, inst.stdout + inst.stderr);
  assert.match(fs.readFileSync(path.join(dest, "list.txt"), "utf8"), /v1-admin/);
  fs.writeFileSync(path.join(srcDir, "list.txt"), "v2-admin\n");
  git(["add", "."]); git(["commit", "-qm", "v2"]);
  const upd = runIn(project, ["tools", "update", "customlists2", "--approve"]);
  assert.equal(upd.status, 0, upd.stdout + upd.stderr);
  assert.match(fs.readFileSync(path.join(dest, "list.txt"), "utf8"), /v2-admin/);
  const siblings = fs.readdirSync(path.dirname(dest));
  assert.ok(!siblings.some((s) => s.includes(".update-tmp") || s.includes(".old-")), `no temp/backup leftovers: ${siblings.join(",")}`);
  const locks = runIn(project, ["sessions", "locks", "list"]).stdout;
  assert.match(locks, /No active locks/);
});

test("plan next: recon phase with no runs recommends the capability planner; after ingest it moves on", (t) => {
  const project = makeProject(t);
  const setAuth = runIn(project, ["scope", "set-authorization", "--status", "granted", "--declaration", "own lab test"]);
  assert.equal(setAuth.status, 0, setAuth.stdout + setAuth.stderr);
  assert.equal(runIn(project, ["scope", "add", "authorized", "example.com"]).status, 0);
  assert.equal(runIn(project, ["plan", "set-phase", "recon"]).status, 0);
  const before = JSON.parse(runIn(project, ["plan", "next", "--json"]).stdout);
  assert.match(before.recommended, /capabilities plan/);
  const fixture = path.join(project.projectDir, "subs.txt");
  fs.writeFileSync(fixture, "api.example.com\n");
  assert.equal(runIn(project, ["recon", "ingest", "--source", "subfinder", "--file", fixture, "--query", "example.com"]).status, 0);
  const after = JSON.parse(runIn(project, ["plan", "next", "--json"]).stdout);
  assert.ok(!/capabilities plan/.test(after.recommended), `moved on from planner advice: ${after.recommended}`);
});

// ---- Capability Layer Phase C ----

test("capabilities status: env presence, recorded opt-in, and budget remaining per service", (t) => {
  const project = makeProject(t);
  assert.equal(runIn(project, ["capabilities", "optin", "shodan", "--approve"]).status, 0);
  project.env.SHODAN_API_KEY = "status-test-key";
  assert.equal(runIn(project, ["sessions", "budget", "set", "service:shodan:queries", "5"]).status, 0);
  const status = JSON.parse(runIn(project, ["capabilities", "status", "--json"]).stdout);
  const shodan = status.services.find((s) => s.id === "shodan");
  assert.equal(shodan.envPresent, true);
  assert.equal(shodan.optedIn, true);
  assert.equal(shodan.budgetRemaining, 5);
  assert.equal(status.services.find((s) => s.id === "censys").optedIn, false);
  assert.ok(status.datasets.some((d) => d.id === "seclists"));
  assert.ok(status.harnessCapabilities.some((h) => h.id === "browser-inapp"));
  assert.ok(!JSON.stringify(status).includes("status-test-key"), "key value never surfaces");
});

test("recon ingest --units: opt-in gated metering consumption, over-budget blocks before persist", (t) => {
  const project = makeProject(t);
  const fixture = path.join(project.projectDir, "shodan.json");
  fs.writeFileSync(fixture, JSON.stringify({ matches: [{ ip_str: "203.0.113.10", hostnames: ["api.example.com"] }] }));
  // No opt-in yet: refused, nothing consumed.
  const denied = runIn(project, ["recon", "ingest", "--source", "shodan", "--file", fixture, "--query", "example.com", "--units", "1"]);
  assert.equal(denied.status, 5, denied.stdout + denied.stderr);
  assert.match(denied.stderr, /opt-in/);
  assert.equal(runIn(project, ["capabilities", "optin", "shodan", "--approve"]).status, 0);
  assert.equal(runIn(project, ["sessions", "budget", "set", "service:shodan:queries", "5"]).status, 0);
  const ok = JSON.parse(runIn(project, ["recon", "ingest", "--source", "shodan", "--file", fixture, "--query", "example.com", "--units", "2", "--via", "shodan-cli", "--json"]).stdout);
  assert.equal(ok.unitsSpent, 2);
  assert.equal(ok.budgetRemainingAfter, 3);
  assert.equal(ok.via, "shodan-cli");
  const runs = JSON.parse(runIn(project, ["recon", "runs", "--source", "shodan", "--json"]).stdout);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].unitsSpent, 2);
  // Over-budget: blocked before persist (different query avoids the TTL skip).
  const over = runIn(project, ["recon", "ingest", "--source", "shodan", "--file", fixture, "--query", "other.example.org", "--units", "99"]);
  assert.equal(over.status, 4, over.stdout + over.stderr);
  assert.match(over.stderr, /budget/);
  const runsAfter = JSON.parse(runIn(project, ["recon", "runs", "--source", "shodan", "--json"]).stdout);
  assert.equal(runsAfter.length, 1, "blocked ingest recorded no run");
  // --units on a non-service source is a usage error.
  const bad = runIn(project, ["recon", "ingest", "--source", "subfinder", "--file", fixture, "--query", "example.com", "--units", "1"]);
  assert.equal(bad.status, 2, bad.stdout + bad.stderr);
  assert.match(bad.stderr, /external-service/);
});

test("catalog Phase C guidance: official execution workflows without TUTREX calling providers", (t) => {
  const project = makeProject(t);
  const list = JSON.parse(runIn(project, ["tools", "list", "--json"]).stdout);
  const guidance = (id) => list.find((e) => e.id === id).installMethods.map((m) => m.instructions ?? "").join("\n");
  assert.match(guidance("shodan"), /shodan search/);
  assert.match(guidance("shodan"), /never calls Shodan itself/);
  assert.match(guidance("censys"), /OFFICIAL Censys CLI/);
  assert.match(guidance("urlscan"), /urlscan\.io\/api\/v1\/search/);
  for (const id of ["shodan", "censys", "urlscan"]) {
    assert.match(guidance(id), /recon ingest --source/);
    assert.match(guidance(id), /--units 1/);
  }
});
