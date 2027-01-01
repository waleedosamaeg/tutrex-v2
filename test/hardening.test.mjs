import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { distUrl, makeProject, runIn, tmpRoot } from "./helpers.mjs";

const { redactSecrets, redactValue } = await import(distUrl("redact.js"));
const { runCapture, runCaptureSync } = await import(distUrl("run.js"));
const { Store } = await import(distUrl("state/store.js"));

test("redactSecrets: JSON fields, URL userinfo, presigned signatures, known token formats", () => {
  const cases = [
    [`{"password": "hunter2secret", "user": "a"}`, "hunter2secret"],
    [`{"api_key": "keyvalue123456"}`, "keyvalue123456"],
    [`{'token': 'tokvalue123456'}`, "tokvalue123456"],
    [`password="two words secret"`, "two words secret"],
    [`fetch https://user:hunter2secret@example.com/path`, "hunter2secret"],
    [`https://x.test/?X-Amz-Signature=abcdef123456&ok=1`, "abcdef123456"],
    [`key sk-1234567890abcdefghij done`, "sk-1234567890abcdefghij"],
    [`slack xoxb-123456789012 done`, "xoxb-123456789012"],
    [`gitlab glpat-1234567890abcdefgh done`, "glpat-1234567890abcdefgh"],
    [`google AIza1234567890abcdefghijkl done`, "AIza1234567890abcdefghijkl"],
    [`Authorization: Bearer supersecrettokenvalue123`, "supersecrettokenvalue123"],
    [`password=hunter2secret`, "hunter2secret"],
  ];
  for (const [input, secret] of cases) {
    const out = redactSecrets(input);
    assert.ok(!out.includes(secret), `leaked ${secret} from: ${input} -> ${out}`);
    assert.match(out, /REDACTED/, input);
  }
  // Benign text survives intact.
  assert.equal(redactSecrets("the quick brown fox jumps"), "the quick brown fox jumps");
  assert.match(redactSecrets("GET /a?signature=zzz999888777 HTTP/1.1"), /REDACTED/);
});

test("redactSecrets: escaped quoted values are entirely masked and JSON remains valid", () => {
  for (const secret of ['FAKE_FIRST"FAKE_SECOND', 'FAKE_FIRST\\FAKE_SECOND', "FAKE_FIRST'FAKE_SECOND", "FAKE_FIRST\nFAKE_SECOND"]) {
    assert.deepEqual(JSON.parse(redactSecrets(JSON.stringify({ password: secret, keep: "ok" }))),
      { password: "[REDACTED]", keep: "ok" });
  }
  assert.equal(redactSecrets('password="FAKE_FIRST\\"FAKE_SECOND" keep=ok'), 'password="[REDACTED]" keep=ok');
  assert.equal(redactSecrets("password='FAKE_FIRST\\'FAKE_SECOND' keep=ok"), "password='[REDACTED]' keep=ok");
  assert.equal(redactSecrets("{'token':'FAKE_FIRST\\'FAKE_SECOND', 'keep':'ok'}"),
    "{'token':'[REDACTED]', 'keep':'ok'}");
  assert.ok(!redactSecrets('password="FAKE_TRUNCATED').includes("FAKE_TRUNCATED"));
});

test("redactValue: structured secret values redacted whole; structural containers preserved", () => {
  assert.deepEqual(redactValue({ authorization: { status: "granted", declaration: "x" } }), { authorization: { status: "granted", declaration: "x" } });
  assert.deepEqual(redactValue({ token: { value: "abc123secret" } }), { token: "[REDACTED]" });
  assert.deepEqual(redactValue({ tokens: ["abc123secret"] }), { tokens: "[REDACTED]" });
  const out = redactValue({ password: "hunter2secret", count: 3, sessionId: "ses_123", nested: [{ apiKey: "keyvalue123456" }] });
  assert.equal(out.password, "[REDACTED]");
  assert.equal(out.count, 3);
  assert.equal(out.sessionId, "ses_123", "session ids are identifiers, not secrets");
  assert.equal(out.nested[0].apiKey, "[REDACTED]");
});

test("runCaptureSync: bounded result metadata, timeout honored", () => {
  const ok = runCaptureSync(process.execPath, ["-e", "process.stdout.write('hello')"], { timeoutMs: 10000 });
  assert.equal(ok.code, 0);
  assert.equal(ok.stdout, "hello");
  assert.equal(ok.timedOut, false);
  assert.equal(ok.truncated, false);
  assert.equal(typeof ok.durationMs, "number");
  const slow = runCaptureSync(process.execPath, ["-e", "setTimeout(()=>{}, 10000)"], { timeoutMs: 250 });
  assert.equal(slow.timedOut, true);
  assert.ok(slow.durationMs < 8000, `timeout took ${slow.durationMs}ms`);
});

test("runCapture (async): output is bounded and flagged truncated, never unbounded", async () => {
  const res = await runCapture(process.execPath, ["-e", "process.stdout.write('x'.repeat(200000))"], { timeoutMs: 10000, maxOutputBytes: 1000 });
  assert.equal(res.code, 0);
  assert.ok(res.stdout.length <= 1000, `captured ${res.stdout.length} bytes`);
  assert.equal(res.truncated, true);
});

test("runCaptureSync: Windows .cmd routing refuses injectable arguments", () => {
  if (process.platform !== "win32") return;
  assert.throws(() => runCaptureSync("probe.cmd", ["%PATH%"]), /refusing .cmd\/\.bat execution/);
  assert.throws(() => runCaptureSync("probe.cmd", ["ok", "line1\nline2"]), /refusing .cmd\/\.bat execution/);
  assert.throws(() => runCaptureSync("probe.cmd", ['has"quote']), /refusing .cmd\/\.bat execution/);
});

function tmpStore(t) {
  const dir = tmpRoot("tutrex-hardening-");
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
  return { dir, store: new Store(dir).open() };
}

test("budgets: positive-integer validation, atomic conditional consume, no refund path", (t) => {
  const { store } = tmpStore(t);
  try {
    store.setBudget("k", 10);
    assert.equal(store.consumeBudget("k", 4).used, 4);
    assert.throws(() => store.consumeBudget("k", -1), /positive integer/);
    assert.throws(() => store.consumeBudget("k", 0), /positive integer/);
    assert.throws(() => store.consumeBudget("k", 1.5), /positive integer/);
    assert.throws(() => store.consumeBudget("k", 7), /exceeded/);
    assert.equal(store.getBudgets()[0].used, 4, "failed consumes change nothing");
    assert.equal(store.consumeBudget("k", 6).used, 10);
    assert.throws(() => store.consumeBudget("missing", 1), /no budget configured/);
    assert.throws(() => store.setBudget("bad", 1.5), /non-negative integer/);
    assert.throws(() => store.setBudget("bad", -2), /non-negative integer/);
  } finally { store.close(); }
});

test("approvals: session-scoped and scope-hash-bound checks fail closed; stale approvals revoked on scope change", (t) => {
  const { store } = tmpStore(t);
  try {
    const bound = store.createApproval({ action: "target.test", resource: "example.com", sessionId: "ses_a", scopeHash: "hash1" });
    store.decideApproval(bound, "granted");
    assert.equal(store.hasApproval("target.test", "example.com", "ses_a", "hash1"), true);
    assert.equal(store.hasApproval("target.test", "example.com", "ses_b", "hash1"), false, "other session must not inherit");
    assert.equal(store.hasApproval("target.test", "example.com", undefined, "hash1"), false, "omitted session must not inherit a session-scoped approval");
    assert.equal(store.hasApproval("target.test", "example.com", "ses_a", "hash2"), false, "old scope approval must not satisfy a new scope");
    const legacy = store.createApproval({ action: "tool.install", resource: "nmap", sessionId: "ses_a" });
    store.decideApproval(legacy, "granted");
    assert.equal(store.hasApproval("tool.install", "nmap", "ses_a"), true);
    assert.equal(store.hasApproval("tool.install", "nmap", "ses_a", "hash1"), false, "unbound approval does not satisfy a scoped check");
    assert.equal(store.revokeStaleApprovals("hash2"), 1, "only the scope-bound approval is revoked");
    assert.equal(store.hasApproval("target.test", "example.com", "ses_a", "hash1"), false);
    assert.equal(store.hasApproval("tool.install", "nmap", "ses_a"), true, "unbound historical approvals are untouched");
    // Expired approvals never pass.
    const exp = store.createApproval({ action: "target.test", resource: "x.test", expiresAt: "2000-01-01T00:00:00.000Z" });
    store.decideApproval(exp, "granted");
    assert.equal(store.hasApproval("target.test", "x.test"), false);
  } finally { store.close(); }
});

test("store migration v4: a v3 database gains approvals.scope_hash and opens cleanly", (t) => {
  const dir = tmpRoot("tutrex-mig-");
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
  const dbDir = path.join(dir, ".tutrex", "coordination");
  fs.mkdirSync(dbDir, { recursive: true });
  const db = new DatabaseSync(path.join(dbDir, "coordination.db"));
  db.exec(`CREATE TABLE approvals (
    approval_id TEXT PRIMARY KEY, session_id TEXT, task_id TEXT, action TEXT NOT NULL, resource TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending', granted_by TEXT, requested_at TEXT NOT NULL, decided_at TEXT, expires_at TEXT)`);
  db.exec("PRAGMA user_version=3");
  db.close();
  const store = new Store(dir).open();
  try {
    const id = store.createApproval({ action: "a", resource: "r", scopeHash: "h9" });
    store.decideApproval(id, "granted");
    assert.equal(store.hasApproval("a", "r", undefined, "h9"), true);
  } finally { store.close(); }
});

test("capability planner: a present-but-unverified executable is never reported ready", async () => {
  const caps = await import(distUrl("capabilities.js"));
  const entry = (id, over) => ({
    id, name: id, kind: "executable", mode: "active", phases: [], auth: { type: "none" }, egressLevel: "none",
    detection: { executables: [id], versionArgs: ["--version"] },
    installMethods: [], status: { state: "present", health: "present-unverified", tutrexInstalled: false }, ...over,
  });
  const plan = caps.buildCapabilityPlan({
    entries: [entry("httpx", {})], reconRuns: [], authorizedAssets: ["example.com"], profile: "recon-full",
    platformOs: "linux", primaryPackageManager: null, budgets: [], optedIn: [], authorizationStatus: "granted",
  });
  const httpx = plan.items.find((i) => i.id === "httpx");
  assert.equal(httpx.status, "unverified");
  assert.equal(httpx.runnable, false);
});

test("recon ingest: re-ingesting the same metered output never double-charges the budget", (t) => {
  const project = makeProject(t);
  assert.equal(runIn(project, ["capabilities", "optin", "shodan", "--approve"]).status, 0);
  assert.equal(runIn(project, ["sessions", "budget", "set", "service:shodan:queries", "5"]).status, 0);
  const fixture = path.join(project.projectDir, "shodan.json");
  fs.writeFileSync(fixture, JSON.stringify({ matches: [{ ip_str: "203.0.113.9", hostnames: ["shared.example.net"] }] }));
  const args = ["recon", "ingest", "--source", "shodan", "--file", fixture, "--query", "example.com", "--units", "2", "--via", "file", "--json"];
  const first = JSON.parse(runIn(project, args).stdout);
  assert.equal(first.unitsSpent, 2);
  const second = JSON.parse(runIn(project, [...args, "--force"]).stdout);
  assert.equal(second.duplicateNoCharge, true, JSON.stringify(second));
  assert.equal(second.unitsSpent, undefined);
  const budgets = runIn(project, ["sessions", "budget", "list"]).stdout;
  assert.match(budgets, /service:shodan:queries: 2\/5/, budgets);
});
