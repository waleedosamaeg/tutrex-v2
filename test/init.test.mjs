import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { makeProject, runIn, runCli } from "./helpers.mjs";

const sha256 = (text) => createHash("sha256").update(text).digest("hex");

test("init generates the complete workspace (spaces + unicode path)", (t) => {
  const { projectDir } = makeProject(t);
  const required = [
    "README.md", "AGENTS.md", "AGENT_COMPATIBILITY.md", "opencode.jsonc",
    ".gitignore", "custom/README.md",
    ".tutrex/manifest.json", ".tutrex/project.yaml", ".tutrex/scope.yaml", ".tutrex/tool-registry.yaml",
    ".tutrex/state/project-state.json", ".tutrex/state/CURRENT_STATUS.md",
    ".tutrex/journal/execution-log.jsonl",
    "opencode.jsonc",
  ];
  for (const rel of required) assert.ok(fs.existsSync(path.join(projectDir, ...rel.split("/"))), rel);
  const config = JSON.parse(fs.readFileSync(path.join(projectDir, "opencode.jsonc"), "utf8"));
  assert.equal(config.default_agent, "tutrex");
  assert.ok(Array.isArray(config.permissions));
  assert.equal(config.compaction.keep.tokens, 24000);
  const manifest = JSON.parse(fs.readFileSync(path.join(projectDir, ".tutrex", "manifest.json"), "utf8"));
  assert.ok(manifest.files.length >= 40);
  for (const f of manifest.files.filter((x) => x.type === "managed")) {
    const fileText = fs.readFileSync(path.join(projectDir, ...f.path.split("/")), "utf8");
    assert.equal(sha256(fileText), f.checksum, `checksum mismatch: ${f.path}`);
  }
  const agents = fs.readdirSync(path.join(projectDir, ".opencode", "agents"));
  for (const a of ["tutrex.md", "methodology-planner.md", "learning-tutor.md", "quality-reviewer.md"]) {
    assert.ok(agents.includes(a), a);
  }
  const commands = fs.readdirSync(path.join(projectDir, ".opencode", "commands")).filter((f) => f.endsWith(".md"));
  assert.ok(commands.length >= 19, `commands=${commands.length}`);
  const skills = fs.readdirSync(path.join(projectDir, ".opencode", "skills"));
  assert.ok(skills.length >= 13, `skills=${skills.length}`);
  const snapshot = JSON.parse(fs.readFileSync(path.join(projectDir, ".tutrex", "state", "project-state.json"), "utf8"));
  assert.equal(snapshot.learningMode, false);
  assert.equal(snapshot.authorizationStatus, "pending");
});

test("init --learning enables project learning by default", (t) => {
  const { projectDir } = makeProject(t, { learning: true });
  const snapshot = JSON.parse(fs.readFileSync(path.join(projectDir, ".tutrex", "state", "project-state.json"), "utf8"));
  assert.equal(snapshot.learningMode, true);
});

test("repeated init preserves user skills, state, and backs up modified managed files", (t) => {
  const project = makeProject(t);
  const { projectDir } = project;
  // Create a task (state must survive re-init).
  assert.equal(runIn(project, ["tasks", "create", "--id", "T-keep", "--objective", "keep me"]).status, 0);
  // User-owned skill + a locally-modified managed file.
  const userSkill = path.join(projectDir, ".opencode", "skills", "my-own-skill");
  fs.mkdirSync(userSkill, { recursive: true });
  fs.writeFileSync(path.join(userSkill, "SKILL.md"), "---\nname: Mine\ndescription: user skill\n---\n# Mine\n");
  const agentsPath = path.join(projectDir, "AGENTS.md");
  fs.appendFileSync(agentsPath, "\n<!-- user tweak -->\n");
  const res = runIn(project, ["init", projectDir]);
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.ok(fs.existsSync(path.join(userSkill, "SKILL.md")), "user skill preserved");
  assert.match(fs.readFileSync(path.join(userSkill, "SKILL.md"), "utf8"), /user skill/);
  const backupsDir = path.join(projectDir, ".tutrex", "backups");
  const backups = fs.existsSync(backupsDir) ? fs.readdirSync(backupsDir) : [];
  assert.ok(backups.some((b) => b.includes("AGENTS.md")), `expected backup, got ${backups}`);
  const tasks = runIn(project, ["tasks", "list", "--json"]);
  assert.match(tasks.stdout, /T-keep/);
});

test("init refuses when unmanaged files collide with managed paths (no --force)", (t) => {
  const { tmpRoot, testEnv } = { tmpRoot: null, testEnv: null };
  void tmpRoot; void testEnv;
  const project = makeProject(t);
  // Remove manifest to simulate a foreign directory with a colliding file.
  fs.rmSync(path.join(project.projectDir, ".tutrex", "manifest.json"));
  fs.writeFileSync(path.join(project.projectDir, "AGENTS.md"), "foreign content\n");
  const res = runIn(project, ["init", project.projectDir]);
  assert.equal(res.status, 4, res.stdout + res.stderr);
  assert.match(res.stderr, /AGENTS\.md/);
  assert.equal(fs.readFileSync(path.join(project.projectDir, "AGENTS.md"), "utf8"), "foreign content\n");
});

test("init in-place (no name) uses current directory", (t) => {
  const project = makeProject(t, { dirName: "inplace-proj" });
  const res = runIn(project, ["init"]);
  assert.equal(res.status, 0, res.stdout + res.stderr);
});
