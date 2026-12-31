import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { makeProject, runIn, runCli, testEnv, REPO_ROOT, tmpRoot } from "./helpers.mjs";
import { validateReportText, scoreReportQualityWeights, buildLearningSkeleton, defaultOutputPreferences, applyPreset, validateOutputPatch } from "../dist/output.js";

const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const skillRel = path.join("templates", "workspace", ".opencode", "skills", "output-intelligence");

test("bundled Output Intelligence skill exists in templates (package-distribution path)", () => {
  const root = path.join(REPO_ROOT, ...skillRel.split(path.sep));
  for (const rel of ["SKILL.md", "fixtures.json", "references/report-templates.md", "references/evidence-standards.md", "references/learning-methodology.md", "references/rtl-ltr-guidelines.md", "references/quality-standards.md", "references/decisions-failures-reproducibility.md", "references/glossary-and-knowledge.md", "references/security-privacy-and-export.md", "examples/bilingual-report.md", "examples/technical-report.md", "tests/rtl-ltr-fixtures.json"]) {
    assert.ok(fs.existsSync(path.join(root, ...rel.split("/"))), rel);
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
  assert.ok(pkg.files.includes("templates"), "npm package must include templates/");
  const skillMd = fs.readFileSync(path.join(root, "SKILL.md"), "utf8");
  assert.match(skillMd, /^---\nname: Output Intelligence Engine/m);
  assert.match(skillMd, /VERIFIED/);
  assert.match(skillMd, /Progressive Disclosure/);
});

test("RTL/LTR fixtures cover all 12 required scenarios", () => {
  const fixtures = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, skillRel, "tests", "rtl-ltr-fixtures.json"), "utf8"));
  const ids = fixtures.cases.map((c) => c.id);
  for (const required of ["arabic-only", "english-only", "mixed-arabic-english", "arabic-with-numbers", "arabic-with-ip", "arabic-with-url", "arabic-with-file-path", "arabic-with-command-flags", "arabic-with-terminal-output", "arabic-english-table", "nested-mixed-lists", "long-technical-identifiers"]) {
    assert.ok(ids.includes(required), required);
  }
  assert.equal(fixtures.cases.length, 12);
});

test("deterministic quality scoring: weights sum to 100, accuracy/depth unavailable to automation", () => {
  assert.equal(scoreReportQualityWeights(), 100);
  const good = "# Report\n\n## Evidence\n\nVERIFIED claim with evidence.\n\n## Limitations\n\nx\n\n## Next Steps\n\ny\n\nCheckpoint: سؤال؟\n";
  const v = validateReportText(good);
  assert.equal(v.passed, true, JSON.stringify(v.issues));
  const byId = Object.fromEntries(v.checks.map((c) => [c.id, c]));
  assert.equal(byId.accuracy.status, "unavailable");
  assert.equal(byId.depth.status, "unavailable");
  assert.equal(byId.evidence.status, "met");
  // Automatic denominator excludes unavailable criteria (20+15+15+10=60).
  assert.equal(v.automaticScore.max, 60);
  assert.equal(v.automaticScore.earned, 60);
});

test("validateReportText catches secrets, VERIFIED-without-evidence, and Bidi controls in code", () => {
  const secret = "# R\n\npassword=hunter2-is-a-secret-token\n";
  assert.equal(validateReportText(secret).passed, false);
  assert.ok(validateReportText(secret).issues.some((i) => /Secret-like/.test(i.message)));

  const unverifiedClaim = "# R\n\n## Summary\n\nVERIFIED vulnerability confirmed everywhere.\n";
  const r2 = validateReportText(unverifiedClaim);
  assert.equal(r2.criticalGates.find((g) => g.id === "verified-claims-have-evidence").ok, false);
  assert.equal(r2.passed, false);

  const bidiInCode = "# R\n\n```bash\nnpm run build \u2066x\n```\n";
  const r3 = validateReportText(bidiInCode);
  assert.equal(r3.criticalGates.find((g) => g.id === "no-bidi-controls-in-code").ok, false);
  assert.equal(r3.passed, false);
});

test("preferences: defaults are Arabic+English terms, persistence opt-in; redact cannot be disabled", () => {
  const d = defaultOutputPreferences();
  assert.equal(d.language, "ar-en-terms");
  assert.equal(d.persistence, false);
  assert.equal(d.redact, true);
  assert.equal(d.preset, "balanced");
  assert.equal(applyPreset("learn").learningMode, "teach-me");
  assert.equal(applyPreset("raw").detail, "raw");
  assert.throws(() => validateOutputPatch({ redact: "off" }), /redaction cannot be disabled/);
  assert.throws(() => validateOutputPatch({ language: "klingon" }), /--language/);
  assert.throws(() => validateOutputPatch({ preset: "nope" }), /--preset/);
});

test("learning skeleton is grounded in supplied records and honest when empty", () => {
  const empty = buildLearningSkeleton({ mode: "quiz-me", task: null, events: [] });
  assert.match(empty, /No task records/);
  const withTask = buildLearningSkeleton({
    mode: "quiz-me",
    task: { taskId: "T-1", objective: "Map the login flow", completionCriteria: "flow diagram recorded" },
    events: [{ type: "TaskStarted" }, { type: "TaskCompleted" }],
  });
  assert.match(withTask, /T-1/);
  assert.match(withTask, /Map the login flow/);
  assert.match(withTask, /evidence/);
  assert.doesNotMatch(withTask, /VERIFIED vulnerability/);
});

test("fresh init installs the bundled skill, registers it, seeds the library, and checksums match", (t) => {
  const project = makeProject(t);
  const { projectDir } = project;
  const skillDir = path.join(projectDir, ".opencode", "skills", "output-intelligence");
  assert.ok(fs.existsSync(path.join(skillDir, "SKILL.md")), "SKILL.md installed");
  assert.ok(fs.existsSync(path.join(skillDir, "references", "rtl-ltr-guidelines.md")), "references installed");
  assert.ok(fs.existsSync(path.join(skillDir, "examples", "bilingual-report.md")), "examples installed");
  const manifest = JSON.parse(fs.readFileSync(path.join(projectDir, ".tutrex", "manifest.json"), "utf8"));
  const entry = manifest.files.find((f) => f.path === ".opencode/skills/output-intelligence/SKILL.md");
  assert.ok(entry, "manifest tracks the skill");
  assert.equal(entry.checksum, sha256(fs.readFileSync(path.join(skillDir, "SKILL.md"), "utf8")));
  const registry = JSON.parse(fs.readFileSync(path.join(projectDir, ".tutrex", "skill-registry.json"), "utf8"));
  assert.ok(registry.installed.some((s) => s.id === "output-intelligence"), "project skill registry");
  const lib = JSON.parse(runIn(project, ["skills", "list", "--global", "--json"]).stdout);
  assert.ok(lib.some((s) => s.id === "output-intelligence"), "global library discoverable");
  const search = runIn(project, ["skills", "search", "output intelligence"]);
  assert.equal(search.status, 0, search.stderr);
  assert.match(search.stdout, /output-intelligence/);
  assert.ok(fs.existsSync(path.join(projectDir, ".opencode", "commands", "output.md")), "/output command installed");
});

test("re-init is idempotent for the bundled skill; modified managed copy is backed up, not silently lost", (t) => {
  const project = makeProject(t);
  const { projectDir } = project;
  const skillPath = path.join(projectDir, ".opencode", "skills", "output-intelligence", "SKILL.md");
  const original = fs.readFileSync(skillPath, "utf8");
  // Idempotent: unchanged re-init keeps identical content and single registry entry.
  assert.equal(runIn(project, ["init", projectDir]).status, 0);
  assert.equal(fs.readFileSync(skillPath, "utf8"), original);
  let registry = JSON.parse(fs.readFileSync(path.join(projectDir, ".tutrex", "skill-registry.json"), "utf8"));
  assert.equal(registry.installed.filter((s) => s.id === "output-intelligence").length, 1);
  // Modified managed file: re-init backs it up before restoring the template copy.
  fs.appendFileSync(skillPath, "\nUSER-TWEAK-MARKER\n");
  assert.equal(runIn(project, ["init", projectDir]).status, 0);
  assert.equal(fs.readFileSync(skillPath, "utf8"), original);
  const backupsDir = path.join(projectDir, ".tutrex", "backups");
  const backups = fs.readdirSync(backupsDir, { recursive: true }).map(String);
  assert.ok(backups.some((b) => b.includes("SKILL.md")), `backup expected, got ${backups}`);
  const backupText = fs.readdirSync(backupsDir, { recursive: true })
    .map((b) => { try { return fs.readFileSync(path.join(backupsDir, String(b)), "utf8"); } catch { return ""; } })
    .join("\n");
  assert.match(backupText, /USER-TWEAK-MARKER/);
  registry = JSON.parse(fs.readFileSync(path.join(projectDir, ".tutrex", "skill-registry.json"), "utf8"));
  assert.equal(registry.installed.filter((s) => s.id === "output-intelligence").length, 1);
});

test("init refuses to overwrite a pre-existing foreign skill with the same id (conflict, preserved)", (t) => {
  const base = tmpRoot("tutrex-conflict-");
  const dir = path.join(base, "foreign proj");
  const skillDir = path.join(dir, ".opencode", "skills", "output-intelligence");
  fs.mkdirSync(skillDir, { recursive: true });
  const foreign = "---\nname: Mine\ndescription: user skill\n---\n# Mine\nUSER-OWNED\n";
  fs.writeFileSync(path.join(skillDir, "SKILL.md"), foreign);
  const env = testEnv();
  t.after(() => { try { fs.rmSync(base, { recursive: true, force: true }); } catch {} try { fs.rmSync(env.TUTREX_HOME, { recursive: true, force: true }); } catch {} });
  const res = runCli(["init", dir], { env });
  assert.equal(res.status, 4, res.stdout + res.stderr);
  assert.match(res.stderr, /output-intelligence\/SKILL\.md/);
  assert.equal(fs.readFileSync(path.join(skillDir, "SKILL.md"), "utf8"), foreign);
});

test("existing project without the skill receives it on re-init (upgrade path), user skills preserved", (t) => {
  const project = makeProject(t);
  const { projectDir } = project;
  // Simulate a pre-Output-Intelligence project: skill dir, manifest entries,
  // and registry entry absent; a user skill present.
  fs.rmSync(path.join(projectDir, ".opencode", "skills", "output-intelligence"), { recursive: true, force: true });
  const manifestPath = path.join(projectDir, ".tutrex", "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  manifest.files = manifest.files.filter((f) => !f.path.startsWith(".opencode/skills/output-intelligence/"));
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  const regPath = path.join(projectDir, ".tutrex", "skill-registry.json");
  const reg = JSON.parse(fs.readFileSync(regPath, "utf8"));
  reg.installed = reg.installed.filter((s) => s.id !== "output-intelligence");
  fs.writeFileSync(regPath, JSON.stringify(reg, null, 2));
  const userSkill = path.join(projectDir, ".opencode", "skills", "my-own-skill");
  fs.mkdirSync(userSkill, { recursive: true });
  fs.writeFileSync(path.join(userSkill, "SKILL.md"), "---\nname: Mine\ndescription: user skill\n---\n# Mine\n");

  assert.equal(runIn(project, ["init", projectDir]).status, 0);
  assert.ok(fs.existsSync(path.join(projectDir, ".opencode", "skills", "output-intelligence", "SKILL.md")), "upgraded install received the skill");
  assert.ok(fs.existsSync(path.join(userSkill, "SKILL.md")), "user skill preserved");
  const manifest2 = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const entry = manifest2.files.find((f) => f.path === ".opencode/skills/output-intelligence/SKILL.md");
  assert.ok(entry);
  assert.equal(entry.checksum, sha256(fs.readFileSync(path.join(projectDir, ".opencode", "skills", "output-intelligence", "SKILL.md"), "utf8")));
  const reg2 = JSON.parse(fs.readFileSync(regPath, "utf8"));
  assert.equal(reg2.installed.filter((s) => s.id === "output-intelligence").length, 1);
  // Output docs seeded for the upgraded project, persistence still opt-in.
  const cfg = JSON.parse(runIn(project, ["output", "config", "--json"]).stdout);
  assert.equal(cfg.persistence, false);
});

test("output config/templates/validate CLI round-trip", (t) => {
  const project = makeProject(t);
  const cfg = JSON.parse(runIn(project, ["output", "config", "--json"]).stdout);
  assert.equal(cfg.language, "ar-en-terms");
  assert.equal(cfg.persistence, false);
  const set = runIn(project, ["output", "config", "set", "--preset", "learn", "--language", "en", "--learning-level", "beginner"]);
  assert.equal(set.status, 0, set.stdout + set.stderr);
  const cfg2 = JSON.parse(runIn(project, ["output", "config", "--json"]).stdout);
  assert.equal(cfg2.preset, "learn");
  assert.equal(cfg2.language, "en");
  assert.equal(cfg2.learningMode, "teach-me");
  const bad = runIn(project, ["output", "config", "set", "--preset", "nope"]);
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /--preset/);

  const templates = JSON.parse(runIn(project, ["output", "templates", "--json"]).stdout);
  assert.ok(templates.categories.includes("recon"));
  assert.ok(templates.templates.recon.sections.includes("Unverified Hypotheses"));
  assert.ok(templates.evidenceLabels.includes("VERIFIED"));
  assert.ok(templates.evidenceLabels.includes("NOT TESTED"));

  const example = path.join(project.projectDir, ".opencode", "skills", "output-intelligence", "examples", "bilingual-report.md");
  const valid = runIn(project, ["output", "validate", "--file", example]);
  assert.equal(valid.status, 0, valid.stdout + valid.stderr);
  assert.match(valid.stdout, /PASSED/);
  assert.match(valid.stdout, /unavailable/);

  const badReport = path.join(project.projectDir, "bad-report.md");
  fs.writeFileSync(badReport, "# R\n\nVERIFIED vulnerability confirmed.\n\npassword=supersecretvalue123\n");
  const invalid = runIn(project, ["output", "validate", "--file", badReport]);
  assert.equal(invalid.status, 1, invalid.stdout + invalid.stderr);
  assert.match(invalid.stdout, /FAILED/);
});

test("knowledge/glossary persistence is opt-in; statuses are evidence-gated; records are deletable", (t) => {
  const project = makeProject(t);
  // Off by default: add refuses and stores nothing (approval-required exit 5).
  const refused = runIn(project, ["output", "glossary", "add", "--term", "Nmap", "--definition", "port scanner"]);
  assert.equal(refused.status, 5, refused.stdout + refused.stderr);
  assert.match(refused.stderr, /opt-in/);
  assert.equal(runIn(project, ["output", "config", "set", "--persistence", "on"]).status, 0);

  const addTerm = runIn(project, ["output", "glossary", "add", "--term", "Nmap", "--arabic", "أداة فحص المنافذ", "--definition", "Network mapper / port scanner", "--related", "recon,services"]);
  assert.equal(addTerm.status, 0, addTerm.stdout + addTerm.stderr);
  const shown = JSON.parse(runIn(project, ["output", "glossary", "show", "nmap", "--json"]).stdout);
  assert.equal(shown.term, "Nmap");
  assert.equal(shown.definition, "Network mapper / port scanner");

  // practiced without evidence is refused; with evidence it records.
  const noEvidence = runIn(project, ["output", "knowledge", "add", "--topic", "HTTP sessions", "--status", "practiced"]);
  assert.notEqual(noEvidence.status, 0);
  assert.match(noEvidence.stderr, /evidence/);
  assert.equal(runIn(project, ["output", "knowledge", "add", "--topic", "HTTP sessions", "--status", "explained", "--related", "cookies,tokens"]).status, 0);
  assert.equal(runIn(project, ["output", "knowledge", "add", "--topic", "HTTP sessions", "--status", "practiced", "--evidence", ".tutrex/evidence/raw/lab-log.txt"]).status, 0);
  const records = JSON.parse(runIn(project, ["output", "knowledge", "list", "--json"]).stdout);
  assert.equal(records.find((r) => r.topic === "HTTP sessions").status, "practiced");
  // Downgrade refused.
  assert.notEqual(runIn(project, ["output", "knowledge", "add", "--topic", "HTTP sessions", "--status", "read"]).status, 0);

  // review recommends only read/explained topics.
  assert.equal(runIn(project, ["output", "knowledge", "add", "--topic", "Cookies", "--status", "read"]).status, 0);
  const review = JSON.parse(runIn(project, ["output", "knowledge", "review", "--json"]).stdout);
  assert.ok(review.some((r) => r.topic === "Cookies" && r.status === "read"));
  assert.ok(!review.some((r) => r.topic === "HTTP sessions"), "practiced topics are not review recommendations");

  // Delete works and is explicit.
  assert.equal(runIn(project, ["output", "glossary", "delete", "Nmap"]).status, 0);
  assert.equal(JSON.parse(runIn(project, ["output", "glossary", "list", "--json"]).stdout).length, 0);
  assert.equal(runIn(project, ["output", "knowledge", "delete", "Cookies"]).status, 0);
});

test("output learn quiz-me is grounded in a recorded task; review with no progress says so", (t) => {
  const project = makeProject(t);
  const emptyReview = runIn(project, ["output", "learn", "--mode", "review", "--no-record"]);
  assert.equal(emptyReview.status, 0, emptyReview.stdout + emptyReview.stderr);
  assert.match(emptyReview.stdout, /review/i);

  assert.equal(runIn(project, ["tasks", "create", "--id", "T-learn", "--objective", "Map the login workflow", "--completion-criteria", "login steps recorded"]).status, 0);
  const quiz = runIn(project, ["output", "learn", "--mode", "quiz-me", "--task", "T-learn", "--no-record"]);
  assert.equal(quiz.status, 0, quiz.stdout + quiz.stderr);
  assert.match(quiz.stdout, /Map the login workflow/);
  assert.match(quiz.stdout, /Checkpoint/);
  const badTask = runIn(project, ["output", "learn", "--mode", "quiz-me", "--task", "T-nope"]);
  assert.notEqual(badTask.status, 0);
});
