import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { makeProject, runIn } from "./helpers.mjs";

const EXPECTED_COMMANDS = [
  "help", "status", "next", "checkpoint", "resume", "start-recon", "review-methodology",
  "explain-last", "teach", "learning-on", "learning-off", "sessions",
  "session-status", "project-tasks", "handoff", "improve-skill", "find-skill",
  "create-skill", "review-skill", "test-skill",
];

const EXPECTED_SKILLS = [
  "scope-manager", "methodology-planner", "recon-assistant", "web-app-mapper",
  "http-traffic-analyzer", "technology-profiler", "scan-result-triage",
  "security-finding-reviewer", "evidence-manager", "pentest-report-writer",
  "learning-tutor", "knowledge-tracker", "output-formatter",
  "bug-hunting-playbooks",
];

test("generated opencode.jsonc is valid V2 config with safe permissions", (t) => {
  const { projectDir } = makeProject(t);
  const config = JSON.parse(fs.readFileSync(path.join(projectDir, "opencode.jsonc"), "utf8"));
  assert.equal(config.$schema, "https://opencode.ai/config.json");
  assert.equal(config.default_agent, "tutrex");
  assert.ok(!("model" in config), "no hardcoded model");
  assert.ok(!("provider" in config) && !("providers" in config), "no hardcoded provider");
  const perms = config.permissions;
  const blocking = perms.filter((p) => p.action === "edit" && String(p.resource).includes("coordination") && p.effect === "deny");
  assert.ok(blocking.length >= 1, "coordination DB edits denied");
  const sudoPolicy = (config.policies ?? []).some((p) => String(p.resource).includes("sudo") && p.effect === "deny");
  assert.equal(sudoPolicy, true);
  const installAsk = perms.some((p) => p.resource === "tutrex tools install *" && p.effect === "ask");
  assert.equal(installAsk, true);
});

test("all expected commands and skills are generated with real content", (t) => {
  const { projectDir } = makeProject(t);
  for (const cmd of EXPECTED_COMMANDS) {
    const p = path.join(projectDir, ".opencode", "commands", `${cmd}.md`);
    assert.ok(fs.existsSync(p), `command ${cmd}`);
    const text = fs.readFileSync(p, "utf8");
    assert.ok(text.length > 200, `command ${cmd} has real body`);
    assert.match(text, /description:/);
  }
  for (const skill of EXPECTED_SKILLS) {
    const p = path.join(projectDir, ".opencode", "skills", skill, "SKILL.md");
    assert.ok(fs.existsSync(p), `skill ${skill}`);
    const text = fs.readFileSync(p, "utf8");
    assert.match(text, /^---\r?\nname:/m, skill);
    assert.match(text, /description:/, skill);
  }
  // Bug-hunting knowledge must ship complete: playbooks, verification, recon/dedupe.
  for (const ref of ["playbooks.md", "verification.md", "recon-priority-dedupe.md", "origin-ip-discovery.md"]) {
    const p = path.join(projectDir, ".opencode", "skills", "bug-hunting-playbooks", "references", ref);
    assert.ok(fs.existsSync(p), `bug-hunting reference ${ref}`);
    assert.ok(fs.readFileSync(p, "utf8").length > 1000, `${ref} has real content`);
  }
  const playbooks = fs.readFileSync(path.join(projectDir, ".opencode", "skills", "bug-hunting-playbooks", "references", "playbooks.md"), "utf8");
  assert.match(playbooks, /Confirm:/, "playbooks carry confirm conditions");
  assert.match(playbooks, /Reject:/, "playbooks carry reject conditions");
});

test("agents carry valid V2 frontmatter (description + mode, no legacy fields)", (t) => {
  const { projectDir } = makeProject(t);
  for (const agent of ["tutrex", "methodology-planner", "learning-tutor", "quality-reviewer"]) {
    const text = fs.readFileSync(path.join(projectDir, ".opencode", "agents", `${agent}.md`), "utf8");
    assert.match(text, /^---\r?\ndescription:/m, agent);
    assert.match(text, /mode: (primary|subagent|all)/, agent);
    assert.ok(!/^permission:/m.test(text), `${agent} uses legacy permission field`);
    assert.ok(!/^tools:/m.test(text), `${agent} uses legacy tools field`);
  }
  const primary = fs.readFileSync(path.join(projectDir, ".opencode", "agents", "tutrex.md"), "utf8");
  assert.match(primary, /mode: primary/);
  assert.match(primary, /bug-hunting-playbooks/, "primary agent knows the bug-hunting skill");
  assert.match(primary, /baseline-vs-injected/, "primary agent knows the verification rule");
});

test("AGENTS.md and README reference AGENT_COMPATIBILITY.md", (t) => {
  const { projectDir } = makeProject(t);
  assert.match(fs.readFileSync(path.join(projectDir, "AGENTS.md"), "utf8"), /AGENT_COMPATIBILITY\.md/);
  assert.match(fs.readFileSync(path.join(projectDir, "README.md"), "utf8"), /AGENT_COMPATIBILITY\.md/);
  assert.match(fs.readFileSync(path.join(projectDir, "AGENT_COMPATIBILITY.md"), "utf8"), /OpenCode/);
});

test("plugin file exists and is best-effort (checkpoint via CLI, errors swallowed)", (t) => {
  const { projectDir } = makeProject(t);
  const plugin = fs.readFileSync(path.join(projectDir, ".opencode", "plugins", "tutrex.ts"), "utf8");
  assert.match(plugin, /compaction/);
  assert.match(plugin, /checkpoint/);
  assert.match(plugin, /best-effort/);
});

test("skills validate/test CLI passes on the generated workspace", (t) => {
  const project = makeProject(t);
  assert.equal(runIn(project, ["skills", "validate"]).status, 0);
  assert.equal(runIn(project, ["skills", "test"]).status, 0);
});
