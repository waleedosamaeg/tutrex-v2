import { test } from "node:test";
import assert from "node:assert/strict";
import { makeProject, runIn } from "./helpers.mjs";

test("Learning Mode defaults OFF at project scope", (t) => {
  const project = makeProject(t);
  const res = runIn(project, ["learning", "show", "--json"]);
  assert.equal(res.status, 0, res.stderr);
  const data = JSON.parse(res.stdout);
  assert.equal(data.effective.enabled, false);
  assert.equal(data.project.enabled, false);
});

test("project, session, and task scopes override with correct priority", (t) => {
  const project = makeProject(t);
  runIn(project, ["sessions", "register", "--session-id", "ses_l"]);
  runIn(project, ["tasks", "create", "--id", "T1", "--objective", "learn task"]);
  assert.equal(runIn(project, ["learning", "set", "--scope", "project", "--on"]).status, 0);
  let data = JSON.parse(runIn(project, ["learning", "show", "--json"]).stdout);
  assert.equal(data.effective.enabled, true);
  assert.equal(data.effective.scope, "project");
  // Session OFF wins over project ON.
  assert.equal(runIn(project, ["learning", "set", "--scope", "session", "--off", "ses_l"]).status, 0);
  data = JSON.parse(runIn(project, ["learning", "show", "--session", "ses_l", "--json"]).stdout);
  assert.equal(data.effective.enabled, false);
  assert.equal(data.effective.scope, "session");
  // Task ON wins over session OFF.
  assert.equal(runIn(project, ["learning", "set", "--scope", "task", "--on", "T1"]).status, 0);
  data = JSON.parse(runIn(project, ["learning", "show", "--session", "ses_l", "--task", "T1", "--json"]).stdout);
  assert.equal(data.effective.enabled, true);
  assert.equal(data.effective.scope, "task");
  // Turning project back off works.
  assert.equal(runIn(project, ["learning", "set", "--scope", "project", "--off"]).status, 0);
});

test("explain-last teaches from recorded history only", (t) => {
  const project = makeProject(t);
  runIn(project, ["sessions", "register", "--session-id", "ses_l"]);
  runIn(project, ["tasks", "create", "--id", "T-explain", "--objective", "passive recon baseline", "--phase", "recon"]);
  runIn(project, ["tasks", "claim", "T-explain", "--session", "ses_l"]);
  runIn(project, ["journal", "append", "--type", "TaskStarted", "--summary", "collected passive records", "--task", "T-explain"]);
  runIn(project, ["tasks", "complete", "T-explain", "--session", "ses_l", "--note", "baseline done", "--artifact", ".tutrex/evidence/baseline.md"]);
  const res = runIn(project, ["learning", "explain-last", "--task", "T-explain"]);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /passive recon baseline/);
  assert.match(res.stdout, /collected passive records|TaskStarted/);
  assert.match(res.stdout, /baseline\.md/);
  // Delivery is recorded at the honest 'explained' level.
  const progress = JSON.parse(runIn(project, ["learning", "progress", "list", "--json"]).stdout);
  assert.ok(progress.some((p) => p.level === "explained"));
});

test("progress levels cannot be inflated without evidence", (t) => {
  const project = makeProject(t);
  const bad = runIn(project, ["learning", "progress", "record", "--topic", "http-basics", "--level", "independent"]);
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /evidence/);
  assert.equal(runIn(project, ["learning", "progress", "record", "--topic", "http-basics", "--level", "explained"]).status, 0);
  assert.equal(runIn(project, ["learning", "progress", "record", "--topic", "http-basics", "--level", "practiced", "--evidence", "lab-run-1"]).status, 0);
  const downgrade = runIn(project, ["learning", "progress", "record", "--topic", "http-basics", "--level", "explained"]);
  assert.notEqual(downgrade.status, 0);
});
