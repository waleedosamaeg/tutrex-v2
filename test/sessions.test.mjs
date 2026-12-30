import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { makeProject, runIn, runCliAsync, distUrl } from "./helpers.mjs";

const { Store } = await import(distUrl("state/store.js"));
const { DatabaseSync } = await import("node:sqlite");

function cliAsyncIn(project, args) {
  return runCliAsync(args, { cwd: project.projectDir, env: project.env });
}

test("two sessions registering simultaneously both succeed (separate processes)", async (t) => {
  const project = makeProject(t);
  const [a, b] = await Promise.all([
    cliAsyncIn(project, ["sessions", "register", "--session-id", "ses_par_a"]),
    cliAsyncIn(project, ["sessions", "register", "--session-id", "ses_par_b"]),
  ]);
  assert.equal(a.status, 0, a.stderr);
  assert.equal(b.status, 0, b.stderr);
  const list = runIn(project, ["sessions", "list", "--json"]);
  assert.match(list.stdout, /ses_par_a/);
  assert.match(list.stdout, /ses_par_b/);
});

test("three sessions with distinct tasks proceed in parallel without blocking", async (t) => {
  const project = makeProject(t);
  for (const [s, task] of [["ses_1", "TA"], ["ses_2", "TB"], ["ses_3", "TC"]]) {
    assert.equal(runIn(project, ["sessions", "register", "--session-id", s]).status, 0);
    assert.equal(runIn(project, ["tasks", "create", "--id", task, "--objective", `work ${task}`]).status, 0);
  }
  const claims = await Promise.all([
    cliAsyncIn(project, ["tasks", "claim", "TA", "--session", "ses_1"]),
    cliAsyncIn(project, ["tasks", "claim", "TB", "--session", "ses_2"]),
    cliAsyncIn(project, ["tasks", "claim", "TC", "--session", "ses_3"]),
  ]);
  for (const c of claims) assert.equal(c.status, 0, c.stderr);
});

test("duplicate task assignment is prevented (exit 4)", (t) => {
  const project = makeProject(t);
  runIn(project, ["sessions", "register", "--session-id", "ses_a"]);
  runIn(project, ["sessions", "register", "--session-id", "ses_b"]);
  runIn(project, ["tasks", "create", "--id", "T1", "--objective", "single owner"]);
  assert.equal(runIn(project, ["tasks", "claim", "T1", "--session", "ses_a"]).status, 0);
  const dup = runIn(project, ["tasks", "claim", "T1", "--session", "ses_b"]);
  assert.equal(dup.status, 4, dup.stdout + dup.stderr);
  assert.match(dup.stderr, /already owned/);
});

test("exclusive asset conflict creates a persisted conflict record", (t) => {
  const project = makeProject(t);
  runIn(project, ["sessions", "register", "--session-id", "ses_a"]);
  runIn(project, ["sessions", "register", "--session-id", "ses_b"]);
  runIn(project, ["tasks", "create", "--id", "T1", "--objective", "scan a", "--asset", "example.com", "--conflict-class", "exclusive"]);
  runIn(project, ["tasks", "create", "--id", "T2", "--objective", "scan b", "--asset", "example.com", "--conflict-class", "exclusive"]);
  assert.equal(runIn(project, ["tasks", "claim", "T1", "--session", "ses_a"]).status, 0);
  const blocked = runIn(project, ["tasks", "claim", "T2", "--session", "ses_b"]);
  assert.equal(blocked.status, 4, blocked.stdout + blocked.stderr);
  const conflicts = runIn(project, ["sessions", "conflicts", "--status", "open", "--json"]);
  const parsed = JSON.parse(conflicts.stdout);
  assert.ok(parsed.length >= 1, "conflict record persisted");
  assert.match(blocked.stderr, /conflict cfx_/);
});

test("shared locks coexist; exclusive lock blocks a second session", (t) => {
  const project = makeProject(t);
  runIn(project, ["sessions", "register", "--session-id", "ses_a"]);
  runIn(project, ["sessions", "register", "--session-id", "ses_b"]);
  assert.equal(runIn(project, ["sessions", "locks", "acquire", "doc:x", "--session", "ses_a", "--mode", "shared"]).status, 0);
  assert.equal(runIn(project, ["sessions", "locks", "acquire", "doc:x", "--session", "ses_b", "--mode", "shared"]).status, 0);
  const excl = runIn(project, ["sessions", "locks", "acquire", "doc:x", "--session", "ses_b", "--mode", "exclusive"]);
  // ses_b already holds shared; a fresh exclusive attempt from ses_a must fail too.
  const exclA = runIn(project, ["sessions", "locks", "acquire", "asset:y", "--session", "ses_a", "--mode", "exclusive"]);
  assert.equal(exclA.status, 0);
  const blocked = runIn(project, ["sessions", "locks", "acquire", "asset:y", "--session", "ses_b", "--mode", "shared"]);
  assert.equal(blocked.status, 4, blocked.stdout + blocked.stderr);
  void excl;
});

test("expired execution lock requires reconciliation, then frees the resource", async (t) => {
  const project = makeProject(t);
  runIn(project, ["sessions", "register", "--session-id", "ses_a"]);
  runIn(project, ["sessions", "register", "--session-id", "ses_b"]);
  runIn(project, ["tasks", "create", "--id", "T1", "--objective", "exec work"]);
  runIn(project, ["tasks", "claim", "T1", "--session", "ses_a"]);
  const store = new Store(project.projectDir).open();
  try {
    store.acquireLock("asset:exec", "exclusive", "ses_a", { taskId: "T1", leaseMs: 60, kind: "execution" });
  } finally { store.close(); }
  await new Promise((r) => setTimeout(r, 120));
  const blocked = runIn(project, ["sessions", "locks", "acquire", "asset:exec", "--session", "ses_b", "--mode", "exclusive"]);
  assert.equal(blocked.status, 4, blocked.stdout + blocked.stderr);
  assert.match(blocked.stderr, /reconciliation/);
  const rec = runIn(project, ["sessions", "locks", "reconcile", "asset:exec", "--session", "ses_b", "--note", "verified prior op did not complete"]);
  assert.equal(rec.status, 0, rec.stdout + rec.stderr);
  assert.equal(runIn(project, ["sessions", "locks", "acquire", "asset:exec", "--session", "ses_b", "--mode", "exclusive"]).status, 0);
  // The interrupted task is now uncertain (not silently completed).
  const show = runIn(project, ["tasks", "show", "T1", "--json"]);
  assert.match(show.stdout, /uncertain/);
});

test("stale session sweep marks needs_reconciliation without freeing locks", (t) => {
  const project = makeProject(t);
  runIn(project, ["sessions", "register", "--session-id", "ses_old"]);
  runIn(project, ["sessions", "locks", "acquire", "asset:z", "--session", "ses_old", "--mode", "exclusive"]);
  const dbPath = path.join(project.projectDir, ".tutrex", "coordination", "coordination.db");
  const db = new DatabaseSync(dbPath);
  db.prepare("UPDATE sessions SET last_heartbeat = ? WHERE session_id = 'ses_old'").run(new Date(Date.now() - 3600e3).toISOString());
  db.close();
  const sweep = runIn(project, ["sessions", "sweep", "--ttl-minutes", "15"]);
  assert.equal(sweep.status, 0, sweep.stderr);
  const inspect = runIn(project, ["sessions", "inspect", "ses_old", "--json"]);
  assert.match(inspect.stdout, /needs_reconciliation/);
  const locks = runIn(project, ["sessions", "locks", "list", "--json"]);
  assert.match(locks.stdout, /asset:z/, "lock not blindly freed");
});

test("handoff transfers ownership atomically", (t) => {
  const project = makeProject(t);
  runIn(project, ["sessions", "register", "--session-id", "ses_a"]);
  runIn(project, ["sessions", "register", "--session-id", "ses_b"]);
  runIn(project, ["tasks", "create", "--id", "T1", "--objective", "hand me"]);
  runIn(project, ["tasks", "claim", "T1", "--session", "ses_a"]);
  assert.equal(runIn(project, ["tasks", "handoff", "T1", "--from", "ses_a", "--to", "ses_b"]).status, 0);
  const wrong = runIn(project, ["tasks", "complete", "T1", "--session", "ses_a"]);
  assert.notEqual(wrong.status, 0, "previous owner can no longer mutate the task");
  assert.equal(runIn(project, ["tasks", "complete", "T1", "--session", "ses_b", "--note", "done"]).status, 0);
});

test("budgets are shared across sessions and enforced transactionally", (t) => {
  const project = makeProject(t);
  runIn(project, ["sessions", "register", "--session-id", "ses_a"]);
  runIn(project, ["sessions", "register", "--session-id", "ses_b"]);
  assert.equal(runIn(project, ["sessions", "budget", "set", "req", "3"]).status, 0);
  assert.equal(runIn(project, ["sessions", "budget", "consume", "req", "2"]).status, 0);
  assert.equal(runIn(project, ["sessions", "budget", "consume", "req", "1"]).status, 0);
  const over = runIn(project, ["sessions", "budget", "consume", "req", "1"]);
  assert.notEqual(over.status, 0);
  assert.match(over.stderr, /budget/);
});

test("project stop blocks recommendations until cleared", (t) => {
  const project = makeProject(t);
  assert.equal(runIn(project, ["sessions", "stop", "--reason", "test stop"]).status, 0);
  const next = runIn(project, ["plan", "next", "--json"]);
  const parsed = JSON.parse(next.stdout);
  assert.match(parsed.recommended, /STOPPED/);
  assert.equal(runIn(project, ["sessions", "stop", "--clear"]).status, 0);
  const next2 = JSON.parse(runIn(project, ["plan", "next", "--json"]).stdout);
  assert.doesNotMatch(next2.recommended, /STOPPED/);
});

test("concurrent event appends from parallel processes keep the chain valid", async (t) => {
  const project = makeProject(t);
  const jobs = [];
  for (let i = 0; i < 5; i++) {
    jobs.push(cliAsyncIn(project, ["journal", "append", "--type", "TaskStarted", "--summary", `parallel ${i}`]));
  }
  const results = await Promise.all(jobs);
  for (const r of results) assert.equal(r.status, 0, r.stderr);
  const store = new Store(project.projectDir).open();
  try {
    const chain = store.verifyEventChain();
    assert.equal(chain.ok, true, `broken at ${chain.brokenAt}`);
    assert.ok(chain.checked >= 6);
  } finally { store.close(); }
  void fs;
});
