import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { makeProject, runIn, distUrl } from "./helpers.mjs";

const { Store } = await import(distUrl("state/store.js"));
const { DatabaseSync } = await import("node:sqlite");

test("event journal: append redacts secrets before persistence", (t) => {
  const project = makeProject(t);
  const secret = "Bearer supersecrettokenvalue123";
  const res = runIn(project, ["journal", "append", "--type", "TaskStarted", "--summary", `used ${secret} and password=hunter2secret`]);
  assert.equal(res.status, 0, res.stderr);
  const journal = fs.readFileSync(path.join(project.projectDir, ".tutrex", "journal", "execution-log.jsonl"), "utf8");
  assert.ok(!journal.includes("supersecrettokenvalue123"), "token leaked into journal export");
  assert.ok(!journal.includes("hunter2secret"), "password leaked into journal export");
  assert.match(journal, /REDACTED/);
  const quoted = JSON.stringify({ password: 'FAKE_FIRST"FAKE_SECOND', keep: "ok" });
  const append = runIn(project, ["journal", "append", "--type", "TaskStarted", "--summary", quoted]);
  assert.equal(append.status, 0, append.stderr);
  const after = fs.readFileSync(path.join(project.projectDir, ".tutrex", "journal", "execution-log.jsonl"), "utf8");
  assert.ok(!after.includes("FAKE_FIRST") && !after.includes("FAKE_SECOND"), "escaped secret leaked into journal export");

});

test("checkpoint creates a database backup and updates snapshot", (t) => {
  const project = makeProject(t);
  assert.equal(runIn(project, ["tasks", "create", "--id", "T1", "--objective", "checkpoint me"]).status, 0);
  const res = runIn(project, ["checkpoint", "--note", "test checkpoint"]);
  assert.equal(res.status, 0, res.stdout + res.stderr);
  const backups = fs.readdirSync(path.join(project.projectDir, ".tutrex", "checkpoints"));
  assert.ok(backups.some((b) => b.endsWith(".db")), backups.join(","));
  assert.ok(backups.some((b) => b.startsWith("snapshot-") && b.endsWith(".json")));
});

test("hash chain verifies and detects tampering", (t) => {
  const project = makeProject(t);
  assert.equal(runIn(project, ["journal", "append", "--type", "TaskStarted", "--summary", "one"]).status, 0);
  assert.equal(runIn(project, ["journal", "append", "--type", "TaskCompleted", "--summary", "two"]).status, 0);
  const store = new Store(project.projectDir).open();
  try {
    assert.equal(store.verifyEventChain().ok, true);
    assert.equal(store.integrityCheck(), "ok");
  } finally { store.close(); }
  // Tamper with a stored payload directly in SQLite.
  const dbPath = path.join(project.projectDir, ".tutrex", "coordination", "coordination.db");
  const db = new DatabaseSync(dbPath);
  db.prepare("UPDATE events SET payload = ? WHERE seq = (SELECT MIN(seq) FROM events)").run('{"summary":"tampered"}');
  db.close();
  const store2 = new Store(project.projectDir).open();
  try {
    assert.equal(store2.verifyEventChain().ok, false);
  } finally { store2.close(); }
});

test("status regenerates a corrupted snapshot file from the database", (t) => {
  const project = makeProject(t);
  assert.equal(runIn(project, ["tasks", "create", "--id", "T9", "--objective", "survive"]).status, 0);
  const snapPath = path.join(project.projectDir, ".tutrex", "state", "project-state.json");
  fs.writeFileSync(snapPath, "{ not json !!!");
  const res = runIn(project, ["status"]);
  assert.equal(res.status, 0, res.stdout + res.stderr);
  const snap = JSON.parse(fs.readFileSync(snapPath, "utf8"));
  assert.ok(snap.tasks.some((task) => task.taskId === "T9"));
});

test("missing coordination DB is rebuilt from the last snapshot (tasks survive)", (t) => {
  const project = makeProject(t);
  assert.equal(runIn(project, ["tasks", "create", "--id", "T-rebuild", "--objective", "rebuild me"]).status, 0);
  assert.equal(runIn(project, ["checkpoint", "--note", "pre-loss"]).status, 0);
  const coord = path.join(project.projectDir, ".tutrex", "coordination");
  for (const f of fs.readdirSync(coord)) {
    if (f.startsWith("coordination.db")) fs.rmSync(path.join(coord, f), { force: true });
  }
  const res = runIn(project, ["tasks", "list", "--json"]);
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.match(res.stdout, /T-rebuild/);
  const corrupt = fs.readdirSync(coord).filter((f) => f.includes("corrupt"));
  void corrupt;
});

test("checkpoint backup is a valid SQLite database", (t) => {
  const project = makeProject(t);
  assert.equal(runIn(project, ["checkpoint", "--note", "backup-check"]).status, 0);
  const dir = path.join(project.projectDir, ".tutrex", "checkpoints");
  const dbFile = fs.readdirSync(dir).find((f) => f.endsWith(".db"));
  assert.ok(dbFile);
  const db = new DatabaseSync(path.join(dir, dbFile), { readOnly: true });
  const row = db.prepare("PRAGMA integrity_check").get();
  assert.equal(Object.values(row)[0], "ok");
  db.close();
});
