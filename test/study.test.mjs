import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { makeProject, runIn, distUrl } from "./helpers.mjs";

const { buildStudyModel, deterministicQuiz, validateStudyNarrative, buildTeachbackPrompts, validateTeachbackResults } = await import(distUrl("study.js"));
const { renderStudyHtml } = await import(distUrl("studyHtml.js"));
const { defaultLearningDoc } = await import(distUrl("learning.js"));

function fixtureFinding(overrides = {}) {
  return {
    id: "F-XSS",
    title: "Reflected payload <script>alert(1)</script> token=supersecretvalue123",
    affectedAsset: "secret-target.example",
    description: "payload reflected <b>raw</b>",
    evidenceRefs: ["ev-1"],
    reproductionSteps: ["step one"],
    impact: "script execution in victim browser",
    severity: "medium",
    severityRationale: "requires interaction",
    confidence: 0.6,
    status: "suspected",
    remediation: "encode output",
    ...overrides,
  };
}

function fixtureModel(overrides = {}) {
  return buildStudyModel({
    projectName: "Fixture Project",
    projectId: "prj_fixture",
    phase: "assessment",
    generatedAt: "2026-12-31T00:00:00.000Z",
    sourceSeq: 42,
    scope: null,
    tasks: [{
      id: "T-1", objective: "Passive recon <script>alert(2)</script>", phase: "recon",
      status: "completed", completionCriteria: "baseline recorded", artifacts: ["ev-baseline.md"],
      createdAt: "2026-12-30T00:00:00.000Z", updatedAt: "2026-12-30T01:00:00.000Z",
    }],
    events: [{ seq: 1, type: "TaskStarted", at: "2026-12-30T00:00:00.000Z", taskId: "T-1", bits: "summary=recon started" }],
    decisions: [],
    findings: [fixtureFinding()],
    links: [],
    hypotheses: [],
    coverage: [{
      id: "authentication", domain: "Authentication Testing", status: "not-reviewed",
      priority: 5, remainingWork: "initial review", evidenceRefs: [], relatedFindings: [],
    }],
    learning: defaultLearningDoc(),
    ...overrides,
  });
}

test("study model: counts, clean-hunt detection, and honest record gaps", () => {
  const model = fixtureModel();
  assert.equal(model.counts.findingsConfirmed, 0);
  assert.equal(model.counts.findingsUnverified, 1);
  assert.equal(model.cleanHunt, true, "suspected-only engagement is a clean hunt, still teachable");
  assert.ok(model.recordQuality.gaps.includes("no-decisions-recorded"));
  assert.ok(model.recordQuality.score >= 0 && model.recordQuality.score <= 100);
});

test("study HTML: escapes markup, redacts secrets, renders RTL Arabic by default lang", () => {
  const model = fixtureModel();
  const html = renderStudyHtml(model, {
    lang: "ar-en-terms", level: "beginner", quiz: deterministicQuiz(model, "ar-en-terms"),
  });
  assert.match(html, /<html lang="ar" dir="rtl">/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/, "finding title must be escaped");
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.doesNotMatch(html, /supersecretvalue123/, "secrets must be redacted before rendering");
  assert.match(html, /token=\[REDACTED\]/);
  assert.match(html, /مفيش ثغرات مؤكدة/, "clean-hunt section is first-class in Arabic");
  assert.match(html, /اختبر نفسك/, "quiz section renders");
  // The only <script> in the file is our own inline quiz engine (escaped payloads above prove injection-safety).
  assert.equal((html.match(/<script>/g) ?? []).length, 1);
});

test("study HTML: English mode is LTR with English clean-hunt copy", () => {
  const model = fixtureModel();
  const html = renderStudyHtml(model, { lang: "en", level: "expert", quiz: deterministicQuiz(model, "en") });
  assert.match(html, /<html lang="en" dir="ltr">/);
  assert.match(html, /No confirmed vulnerabilities/);
});

test("study HTML: sanitize-for-sharing replaces recorded target identifiers", () => {
  const model = fixtureModel();
  const plain = renderStudyHtml(model, { lang: "en", level: "intermediate", quiz: [] });
  assert.match(plain, /secret-target\.example/);
  const sanitized = renderStudyHtml(model, { lang: "en", level: "intermediate", quiz: [], sanitizeForSharing: true });
  assert.doesNotMatch(sanitized, /secret-target\.example/);
  assert.match(sanitized, /example\.test/);
});

test("narrative validation: bounds, labels, and mandatory quiz answer keys", () => {
  const ok = validateStudyNarrative({
    title: "رحلة تعليمية",
    concepts: [{ title: "Evidence gate", body: "شرح المفهوم", example: "مثال توضيحي صغير", label: "example" }],
    lessons: ["درس"],
    quiz: [{ question: "س؟", choices: ["أ", "ب"], answer: 1, explanation: "لأن..." }],
  });
  assert.equal(ok.concepts[0].label, "example");
  assert.equal(ok.quiz[0].answer, 1);

  assert.throws(
    () => validateStudyNarrative({ quiz: [{ question: "بدون إجابة؟" }] }),
    /answer is required/,
  );
  assert.throws(
    () => validateStudyNarrative({ concepts: [{ title: "x", body: "y", label: "invented" }] }),
    /label must be one of/,
  );
  assert.throws(
    () => validateStudyNarrative({ quiz: Array.from({ length: 61 }, (_, i) => ({ question: `q${i}`, answer: "a" })) }),
    /more than 60/,
  );
  assert.throws(
    () => validateStudyNarrative({ quiz: [{ question: "q", choices: ["only"], answer: 0 }] }),
    /at least 2 options/,
  );
});

test("study generate (integration): journey with a validated finding teaches from it", (t) => {
  const project = makeProject(t);
  assert.equal(runIn(project, ["sessions", "register", "--session-id", "ses_study"]).status, 0);
  assert.equal(runIn(project, ["scope", "add", "authorized", "example.com"]).status, 0);
  assert.equal(runIn(project, ["scope", "set-authorization", "--status", "granted", "--declaration", "owner authorized fixture"]).status, 0);
  assert.equal(runIn(project, ["tasks", "create", "--id", "T-recon", "--objective", "passive baseline", "--phase", "recon", "--completion-criteria", "baseline recorded"]).status, 0);
  assert.equal(runIn(project, ["tasks", "claim", "T-recon", "--session", "ses_study"]).status, 0);
  assert.equal(runIn(project, ["journal", "append", "--type", "TaskStarted", "--summary", "collected passive records", "--task", "T-recon"]).status, 0);
  assert.equal(runIn(project, ["tasks", "complete", "T-recon", "--session", "ses_study", "--note", "baseline done", "--artifact", ".tutrex/evidence/baseline.md"]).status, 0);
  const created = runIn(project, [
    "findings", "create", "--id", "F-1", "--title", "Missing security header",
    "--asset", "example.com", "--description", "header absent on responses",
    "--impact", "clickjacking exposure", "--severity", "low",
    "--severity-rationale", "defense in depth",
    "--confidence", "0.9", "--status", "suspected",
    "--evidence", "ev-header-1", "--reproduction", "curl -sI https://example.com",
    "--remediation", "Add X-Frame-Options header",
  ]);
  assert.equal(created.status, 0, created.stdout + created.stderr);
  assert.equal(runIn(project, ["findings", "validate", "F-1", "--promote"]).status, 0);

  const res = runIn(project, ["study", "generate", "--json"]);
  assert.equal(res.status, 0, res.stderr);
  const data = JSON.parse(res.stdout);
  assert.equal(data.lang, "ar-en-terms", "shipped default language is ar-en-terms");
  assert.ok(data.quizCount >= 4, `deterministic quiz present (got ${data.quizCount})`);
  assert.equal(data.counts.findingsConfirmed, 1);

  const html = fs.readFileSync(data.out, "utf8");
  assert.match(html, /passive baseline/);
  assert.match(html, /Missing security header/);
  assert.match(html, /<html lang="ar" dir="rtl">/);
  assert.doesNotMatch(html, /مفيش ثغرات مؤكدة/, "validated finding means not a clean hunt");

  const manifest = JSON.parse(fs.readFileSync(data.manifest, "utf8"));
  assert.equal(manifest.type, "tutrex-study");
  assert.equal(manifest.narrative, false);
  assert.match(manifest.htmlSha256, /^[0-9a-f]{64}$/);

  const progress = JSON.parse(runIn(project, ["learning", "progress", "list", "--json"]).stdout);
  assert.ok(progress.some((p) => p.topic.startsWith("study:") && p.level === "explained"));
});

test("study generate (integration): clean hunt + agent narrative + quiz, and sanitize mode", (t) => {
  const project = makeProject(t);
  const narrativeDir = path.join(project.projectDir, ".tutrex", "study");
  fs.mkdirSync(narrativeDir, { recursive: true });
  const narrativePath = path.join(narrativeDir, "narrative.json");
  fs.writeFileSync(narrativePath, JSON.stringify({
    title: "Clean hunt, taught properly",
    intro: "Nothing confirmed — here is what was tested and what remains unknown.",
    concepts: [{
      title: "Why passive-first matters",
      body: "Passive observation builds the map before active probing, so hypotheses rest on evidence instead of guesses.",
      example: "Illustrative only: in a lab, list certificates from public logs before touching the target.",
      label: "example",
    }],
    lessons: ["Record the rationale while deciding, not after."],
    labPlan: ["Rebuild a passive baseline for a lab target and compare coverage."],
    quiz: [{
      question: "Why keep suspected findings out of confirmed counts?",
      choices: ["They are boring", "They have not passed the evidence gate", "Reports look longer"],
      answer: 1,
      explanation: "Confirmed means reproduced with evidence in scope.",
      difficulty: "comprehension",
    }],
  }));

  const res = runIn(project, ["study", "generate", "--json", "--lang", "en", "--narrative", ".tutrex/study/narrative.json"]);
  assert.equal(res.status, 0, res.stderr);
  const data = JSON.parse(res.stdout);
  assert.equal(data.lang, "en");
  assert.equal(data.counts.findingsConfirmed, 0);
  assert.ok(data.quizCount >= 5, "agent quiz + deterministic fillers");

  const html = fs.readFileSync(data.out, "utf8");
  assert.match(html, /Clean hunt, taught properly/);
  assert.match(html, /Why passive-first matters/);
  assert.match(html, /Why keep suspected findings out of confirmed counts\?/);
  assert.match(html, /No confirmed vulnerabilities/);
  const manifest = JSON.parse(fs.readFileSync(data.manifest, "utf8"));
  assert.equal(manifest.narrative, true);
  assert.equal(manifest.concepts, 1);
});

test("study generate: invalid narrative is refused before rendering", (t) => {
  const project = makeProject(t);
  const bad = path.join(project.projectDir, "bad-narrative.json");
  fs.writeFileSync(bad, JSON.stringify({ quiz: [{ question: "سؤال بلا إجابة؟" }] }));
  const res = runIn(project, ["study", "generate", "--narrative", "bad-narrative.json"]);
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /answer is required/);
});

test("study model: learning queue and gap-driven quiz come from real gaps", () => {
  const model = fixtureModel({
    findings: [fixtureFinding({ evidenceRefs: [], impact: "" })],
    hypotheses: [{
      id: "H-9", description: "token fixation possible", component: "auth", securityProperty: "session integrity",
      rationale: "", evidenceRefs: [], contradictingEvidence: [], preconditions: [], confidence: 0.7,
      risk: { impact: 4, likelihood: 3 }, validationCost: 2, proposedValidation: "lab: login twice, compare cookie pre/post auth",
      requiredApprovals: [], completionCriteria: "", status: "needs-evidence", priorityScore: 1,
      createdAt: "2026-12-30T00:00:00.000Z", updatedAt: "2026-12-30T00:00:00.000Z",
    }],
  });
  const gateItem = model.learningQueue.find((q) => q.kind === "gate-gap" && q.ref === "F-XSS");
  assert.ok(gateItem, "suspected finding with gate misses tops the queue");
  assert.equal(gateItem.priority, 9, "missing evidence is the highest-priority gap");
  assert.ok(model.learningQueue.some((q) => q.kind === "hypothesis-open" && q.ref === "H-9"));

  const quiz = deterministicQuiz(model, "en");
  const gateQ = quiz.find((q) => q.question.includes("F-XSS"));
  assert.ok(gateQ, "deterministic quiz asks about this finding's exact gate gaps");
  assert.match(String(gateQ.answer), /evidence/);
  const hypQ = quiz.find((q) => q.question.includes("H-9"));
  assert.ok(hypQ, "deterministic quiz asks for the recorded validation plan");
  assert.match(String(hypQ.answer), /login twice/);
});

test("study HTML Phase B: AppMap, references, learning queue, compare delta, missed-export", () => {
  const model = fixtureModel({
    appMap: {
      version: 1,
      architecture: [{ id: "web", name: "Web App", sensitivity: "normal" }],
      dataCategories: [{ name: "Session tokens", sensitivity: "critical" }],
      unresolvedQuestions: ["Who owns token rotation?"],
      assumptions: [],
    },
    knowledge: [{ id: "k1", title: "OWASP Testing Guide", publisher: "OWASP Foundation", trust: "official-standard", lastVerifiedAt: "2026-01-01" }],
    glossary: [{ term: "evidence gate", arabic: "بوابة الأدلة" }],
    compare: {
      generatedAt: "2026-12-01T00:00:00.000Z", sourceSeq: 5, recordQualityScore: 10,
      counts: { tasksCompleted: 0, findingsConfirmed: 0, coverageReviewed: 0, events: 0 },
    },
  });
  const html = renderStudyHtml(model, { lang: "ar-en-terms", level: "intermediate", quiz: deterministicQuiz(model, "ar-en-terms") });
  assert.match(html, /Web App/);
  assert.match(html, /Session tokens/);
  assert.match(html, /Who owns token rotation\?/);
  assert.match(html, /OWASP Testing Guide/);
  assert.match(html, /evidence gate/);
  assert.match(html, /قائمة أولويات التعلم/);
  assert.match(html, /gate-gap/, "queue kinds stay visible as technical terms");
  assert.match(html, /نموك من الدراسة/, "growth comparison section renders");
  assert.match(html, /\+1/, "tasksCompleted delta vs previous manifest");
  assert.match(html, /انسخ الأسئلة اللي غلطتها/, "missed-export button closes the feedback loop");
  assert.match(html, /export-missed/);
});

test("study context (integration): bounded Agent pack with queue and blueprint", (t) => {
  const project = makeProject(t);
  assert.equal(runIn(project, ["sessions", "register", "--session-id", "ses_ctx"]).status, 0);
  assert.equal(runIn(project, ["tasks", "create", "--id", "T-1", "--objective", "auth review", "--phase", "assessment"]).status, 0);
  const finding = runIn(project, ["findings", "create", "--id", "F-1", "--title", "Weak session cookie flags", "--asset", "example.com"]);
  assert.equal(finding.status, 0, finding.stdout + finding.stderr);
  const hyp = runIn(project, ["hypotheses", "create", "--id", "H-1", "--description", "session fixation possible", "--validation", "lab login-flow check"]);
  assert.equal(hyp.status, 0, hyp.stdout + hyp.stderr);

  const human = runIn(project, ["study", "context"]);
  assert.equal(human.status, 0, human.stderr);
  assert.match(human.stdout, /Learning queue/);

  const res = runIn(project, ["study", "context", "--json"]);
  assert.equal(res.status, 0, res.stderr);
  const pack = JSON.parse(res.stdout);
  assert.equal(pack.type, "tutrex-study-context");
  assert.equal(pack.cleanHunt, true);
  assert.ok(pack.findings.some((f) => f.id === "F-1" && f.gatePassed === false));
  assert.ok(pack.learningQueue.some((q) => q.kind === "gate-gap" && q.ref === "F-1"));
  assert.ok(pack.quizBlueprint.angles.includes("gate-gap:F-1"));
  assert.ok(pack.quizBlueprint.suggestedTotal >= 10);
  assert.ok(Array.isArray(pack.instructions) && pack.instructions.length >= 3);
});

test("study flashcards (integration): Anki TSV from narrative quiz + concepts", (t) => {
  const project = makeProject(t);
  const dir = path.join(project.projectDir, ".tutrex", "study");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "narrative.json"), JSON.stringify({
    concepts: [{ title: "Evidence gate", body: "Suspected stays suspected until reproduced with evidence in scope.", label: "background" }],
    quiz: [{ question: "When can a suspected finding be promoted?", choices: ["Scanner says critical", "Gate passes with evidence"], answer: 1, explanation: "Promotion is an evidence decision." }],
  }));
  const res = runIn(project, ["study", "flashcards", "--json", "--narrative", ".tutrex/study/narrative.json"]);
  assert.equal(res.status, 0, res.stderr);
  const data = JSON.parse(res.stdout);
  assert.ok(data.cards >= 5, "narrative quiz + concept + deterministic fillers");
  const lines = fs.readFileSync(data.out, "utf8").trim().split("\n").filter(Boolean);
  assert.equal(lines.length, data.cards);
  for (const line of lines) assert.equal(line.split("\t").length, 3, `Anki row must be front/back/tags: ${line}`);
  const all = lines.join("\n");
  assert.match(all, /When can a suspected finding be promoted\?/);
  assert.match(all, /Teach-back: Evidence gate/);
  assert.match(all, /tutrex-study/);
});

test("study generate --compare (integration): growth delta against previous manifest", (t) => {
  const project = makeProject(t);
  assert.equal(runIn(project, ["sessions", "register", "--session-id", "ses_cmp"]).status, 0);
  const completeTask = (id) => {
    assert.equal(runIn(project, ["tasks", "create", "--id", id, "--objective", `work ${id}`]).status, 0);
    assert.equal(runIn(project, ["tasks", "claim", id, "--session", "ses_cmp"]).status, 0);
    assert.equal(runIn(project, ["tasks", "complete", id, "--session", "ses_cmp", "--note", "done"]).status, 0);
  };
  completeTask("T-first");
  const first = runIn(project, ["study", "generate", "--json", "--no-record"]);
  assert.equal(first.status, 0, first.stderr);
  const firstData = JSON.parse(first.stdout);

  completeTask("T-second");
  const second = runIn(project, ["study", "generate", "--json", "--no-record", "--compare", firstData.manifest]);
  assert.equal(second.status, 0, second.stderr);
  const secondData = JSON.parse(second.stdout);
  assert.equal(secondData.counts.tasksCompleted, 2);
  const html = fs.readFileSync(secondData.out, "utf8");
  assert.match(html, /نموك من الدراسة/);
  assert.match(html, /\+1/);
});

test("teachback prompts: anchored to gate gaps, rejected hypotheses, and counterexamples", () => {
  const model = fixtureModel({
    findings: [
      fixtureFinding({ evidenceRefs: [], impact: "" }),
      fixtureFinding({ id: "F-OK", title: "Security header missing", status: "confirmed", evidenceRefs: ["ev-2"], impact: "framing" }),
    ],
    hypotheses: [{
      id: "H-7", description: "session fixation via login", component: "auth", securityProperty: "session integrity",
      rationale: "", evidenceRefs: [], contradictingEvidence: [], preconditions: [], confidence: 0.6,
      risk: { impact: 4, likelihood: 2 }, validationCost: 2, proposedValidation: "lab login-flow check",
      requiredApprovals: [], completionCriteria: "", status: "rejected", priorityScore: 1,
      finalAssessment: "lab showed cookie rotated at login, contradicting fixation",
      createdAt: "2026-12-30T00:00:00.000Z", updatedAt: "2026-12-30T00:00:00.000Z",
    }],
  });
  const prompts = buildTeachbackPrompts(model, { lang: "en", count: 12 });
  assert.ok(prompts.length >= 3);
  assert.deepEqual(prompts.map((p) => p.id), prompts.map((_, i) => `TB-${i + 1}`));
  for (const p of prompts) {
    assert.ok(p.mustCover.length >= 1, `${p.id} needs rubric anchors`);
    assert.ok(p.followUps.length >= 2, `${p.id} needs probing follow-ups`);
    assert.ok(p.misconceptionTrap.length > 0);
  }
  const gate = prompts.find((p) => p.kind === "gate-judgement" && p.ref === "F-XSS");
  assert.ok(gate, "suspected finding with gate gaps becomes a judgement prompt");
  assert.ok(gate.mustCover.includes("evidence"));
  const hyp = prompts.find((p) => p.ref === "H-7");
  assert.ok(hyp, "rejected hypothesis becomes a reasoning prompt");
  assert.match(hyp.mustCover.join(" "), /cookie rotated/);
  const counter = prompts.find((p) => p.kind === "counterexample");
  assert.ok(counter, "a confirmed finding yields a counterexample/transfer prompt");
  // English prompts stay English; Arabic mode localizes the ask.
  const arPrompts = buildTeachbackPrompts(model, { lang: "ar-en-terms", count: 12 });
  assert.match(arPrompts.find((p) => p.ref === "F-XSS").prompt, /لسه suspected/);
});

test("teachback results validation: known ids, 0..3 scores, demonstrated summaries", () => {
  const model = fixtureModel();
  const prompts = buildTeachbackPrompts(model, { lang: "en", count: 5 });
  const first = prompts[0];
  const ok = validateTeachbackResults({
    items: [{ id: first.id, score: 2, feedback: "solid", progressLevel: "practiced", demonstratedSummary: "explained unaided" }],
  }, prompts);
  assert.equal(ok[0].score, 2);

  assert.throws(() => validateTeachbackResults({ items: [{ id: "TB-99", score: 1, feedback: "x" }] }, prompts), /unknown prompt/);
  assert.throws(() => validateTeachbackResults({ items: [{ id: first.id, score: 4, feedback: "x" }] }, prompts), /0\.\.3/);
  assert.throws(
    () => validateTeachbackResults({ items: [{ id: first.id, score: 2, feedback: "x", progressLevel: "practiced" }] }, prompts),
    /demonstratedSummary/,
  );
});

test("teachback start+grade (integration): session lifecycle and honest progress", (t) => {
  const project = makeProject(t);
  assert.equal(runIn(project, ["sessions", "register", "--session-id", "ses_tb"]).status, 0);
  const created = runIn(project, ["findings", "create", "--id", "F-1", "--title", "Weak session cookie flags", "--asset", "example.com"]);
  assert.equal(created.status, 0, created.stdout + created.stderr);
  assert.equal(runIn(project, ["decisions", "append", "--title", "Passive before active", "--rationale", "passive baseline first to avoid noise on a shared training target"]).status, 0);

  const start = runIn(project, ["study", "teachback", "start", "--json", "--count", "4"]);
  assert.equal(start.status, 0, start.stderr);
  const started = JSON.parse(start.stdout);
  assert.ok(started.prompts >= 2, `teachable material present (got ${started.prompts})`);
  const session = JSON.parse(fs.readFileSync(started.session, "utf8"));
  assert.equal(session.type, "tutrex-teachback-session");
  assert.equal(session.status, "active");
  const gatePrompt = session.prompts.find((p) => p.ref === "F-1");
  assert.ok(gatePrompt, "session includes a prompt anchored to the suspected finding");
  assert.ok(gatePrompt.mustCover.includes("evidence") || gatePrompt.mustCover.length >= 1);

  // Invalid results are refused and leave the session active.
  const badPath = path.join(project.projectDir, "bad-results.json");
  fs.writeFileSync(badPath, JSON.stringify({ items: [{ id: "TB-99", score: 1, feedback: "x" }] }));
  const bad = runIn(project, ["study", "teachback", "grade", "--session", started.session, "--results", "bad-results.json"]);
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /unknown prompt/);

  const goodPath = path.join(project.projectDir, "results.json");
  fs.writeFileSync(goodPath, JSON.stringify({
    items: [{
      id: gatePrompt.id, score: 2,
      feedback: "named the missing evidence items unaided",
      misconceptions: [],
      progressLevel: "practiced",
      demonstratedSummary: "explained the exact gate gaps for F-1 without hints",
    }],
  }));
  const grade = runIn(project, ["study", "teachback", "grade", "--json", "--session", started.session, "--results", "results.json"]);
  assert.equal(grade.status, 0, grade.stderr);
  const graded = JSON.parse(grade.stdout);
  assert.equal(graded.totalScore, 2);
  assert.equal(graded.maxScore, session.prompts.length * 3);
  assert.ok(graded.recordedTopics.some((x) => x === "teachback:F-1"));

  const progress = JSON.parse(runIn(project, ["learning", "progress", "list", "--json"]).stdout);
  assert.ok(progress.some((p) => p.topic === "teachback:F-1" && p.level === "practiced"));

  const gradedSession = JSON.parse(fs.readFileSync(started.session, "utf8"));
  assert.equal(gradedSession.status, "graded");

  const again = runIn(project, ["study", "teachback", "grade", "--session", started.session, "--results", "results.json"]);
  assert.notEqual(again.status, 0);
  assert.match(again.stderr, /already graded/);
});

test("teachback start refuses an empty engagement honestly", (t) => {
  const project = makeProject(t);
  const res = runIn(project, ["study", "teachback", "start"]);
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /no teachable material/);
});
