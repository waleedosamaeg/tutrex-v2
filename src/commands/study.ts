import * as fs from "node:fs";
import * as path from "node:path";
import { TutrexError, EXIT, nowIso } from "../errors.js";
import { atomicWriteFile, sha256 } from "../atomic.js";
import { withProject, opt, has, print, type CmdCtx } from "./common.js";
import type { ProjectContext } from "../state/project.js";
import { seedCoverage, type Finding, type FindingLink, type Hypothesis } from "../intel.js";
import { seedKnowledge, type KnowledgeSource } from "../knowledge.js";
import { defaultLearningDoc, recordProgress, type LearningDoc } from "../learning.js";
import { normalizeOutputPreferences, normalizeGlossaryDoc } from "../output.js";
import { redactValue } from "../redact.js";
import { serializeTask } from "../state/store.js";
import { parseJsonSafe } from "./jsonsafe.js";
import {
  STUDY_LANGUAGES, STUDY_LEVELS, buildStudyModel, deterministicQuiz, validateStudyNarrative,
  buildTeachbackPrompts, validateTeachbackResults,
  type StudyCompareSummary, type StudyEvent, type StudyLang, type StudyLevel, type StudyModel, type StudyNarrative,
  type TeachbackPrompt,
} from "../study.js";
import { renderStudyHtml } from "../studyHtml.js";

function loadLearning(p: ProjectContext): LearningDoc {
  const doc = p.store.getDoc<LearningDoc>("learning") ?? defaultLearningDoc();
  return doc.project ? doc : defaultLearningDoc();
}

function eventBits(payload: Record<string, unknown>): string {
  const preferred = ["summary", "title", "tool", "target", "artifact", "status", "note"];
  const picked: string[] = [];
  for (const k of preferred) {
    const v = payload[k];
    if (typeof v === "string" && v.trim()) picked.push(`${k}=${v}`);
  }
  if (!picked.length) {
    for (const [k, v] of Object.entries(payload)) {
      if (picked.length >= 3) break;
      if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") picked.push(`${k}=${String(v)}`);
    }
  }
  return picked.join(", ").slice(0, 300);
}

function resolveStudyPrefs(ctx: CmdCtx, p: ProjectContext): { lang: StudyLang; level: StudyLevel } {
  const prefs = normalizeOutputPreferences(p.store.getDoc("output"));
  const langRaw = opt(ctx, "lang") ?? prefs.language;
  if (!(STUDY_LANGUAGES as readonly string[]).includes(langRaw)) {
    throw new TutrexError(`--lang must be one of ${STUDY_LANGUAGES.join(", ")} (got "${langRaw}")`, "E_VALIDATION");
  }
  const levelRaw = opt(ctx, "level") ?? prefs.learningLevel;
  if (!STUDY_LEVELS.includes(levelRaw as StudyLevel)) {
    throw new TutrexError(`--level must be one of ${STUDY_LEVELS.join(", ")} (got "${levelRaw}")`, "E_VALIDATION");
  }
  return { lang: langRaw as StudyLang, level: levelRaw as StudyLevel };
}

function loadNarrative(p: ProjectContext, ctx: CmdCtx): StudyNarrative | undefined {
  const narrativePathRaw = opt(ctx, "narrative");
  if (!narrativePathRaw) return undefined;
  const narrativePath = path.isAbsolute(narrativePathRaw) ? narrativePathRaw : path.join(p.projectDir, narrativePathRaw);
  if (!fs.existsSync(narrativePath)) throw new TutrexError(`narrative file not found: ${narrativePath}`, "E_NOT_FOUND");
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(narrativePath, "utf8")) as unknown;
  } catch (e) {
    throw new TutrexError(`narrative file is invalid JSON: ${(e as Error).message}`, "E_VALIDATION");
  }
  return validateStudyNarrative(parsed);
}

function loadCompare(p: ProjectContext, ctx: CmdCtx): StudyCompareSummary | null {
  const raw = opt(ctx, "compare");
  if (!raw) return null;
  const comparePath = path.isAbsolute(raw) ? raw : path.join(p.projectDir, raw);
  if (!fs.existsSync(comparePath)) throw new TutrexError(`compare manifest not found: ${comparePath}`, "E_NOT_FOUND");
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(fs.readFileSync(comparePath, "utf8")) as Record<string, unknown>;
  } catch (e) {
    throw new TutrexError(`compare manifest is invalid JSON: ${(e as Error).message}`, "E_VALIDATION");
  }
  if (parsed.type !== "tutrex-study" || typeof parsed.counts !== "object" || parsed.counts === null) {
    throw new TutrexError("compare manifest must be a tutrex-study .manifest.json sidecar", "E_VALIDATION");
  }
  const counts = parsed.counts as Record<string, unknown>;
  const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  return {
    generatedAt: String(parsed.generatedAt ?? ""),
    sourceSeq: num(parsed.sourceSeq) ?? 0,
    recordQualityScore: num(parsed.recordQualityScore) ?? 0,
    counts: {
      tasksCompleted: num(counts.tasksCompleted),
      findingsConfirmed: num(counts.findingsConfirmed),
      coverageReviewed: num(counts.coverageReviewed),
      hypothesesRejected: num(counts.hypothesesRejected),
      events: num(counts.events),
    },
  };
}

function buildModel(p: ProjectContext, taskFilter: string | undefined, compare: StudyCompareSummary | null): StudyModel {
  if (taskFilter && !p.store.getTask(taskFilter)) {
    throw new TutrexError(`unknown task "${taskFilter}"`, "E_NOT_FOUND");
  }
  const allTasks = p.store.listTasks().map((t) => {
    const s = serializeTask(t);
    return {
      id: String(s.taskId),
      objective: String(s.objective ?? ""),
      phase: (s.phase as string | null) ?? null,
      status: String(s.status ?? ""),
      completionCriteria: (s.completionCriteria as string | null) ?? null,
      artifacts: Array.isArray(s.artifacts) ? s.artifacts.map(String) : [],
      createdAt: String(s.createdAt ?? ""),
      updatedAt: String(s.updatedAt ?? ""),
    };
  });
  const tasks = taskFilter ? allTasks.filter((t) => t.id === taskFilter) : allTasks;

  const allEvents: StudyEvent[] = p.store.listEvents(0, 100000).map((e) => {
    let payload: Record<string, unknown> = {};
    try { payload = parseJsonSafe(e.payload, "event payload") as Record<string, unknown>; } catch { payload = {}; }
    return { seq: e.seq, type: e.type, at: e.created_at, taskId: e.task_id, bits: eventBits(payload) };
  });
  const events = taskFilter ? allEvents.filter((e) => e.taskId === taskFilter) : allEvents;

  const methodology = p.store.getDoc<{ decisions?: Array<Record<string, unknown>> }>("methodology");
  const decisions = (methodology?.decisions ?? []).map((d) => ({
    title: String(d.title ?? ""),
    rationale: String(d.rationale ?? ""),
    at: String(d.at ?? ""),
  }));

  const covDoc = p.store.getDoc<{ domains?: Array<Record<string, unknown>> }>("coverage");
  const coverageRaw: Array<Record<string, unknown>> = covDoc?.domains
    ?? (seedCoverage().domains as unknown as Array<Record<string, unknown>>);

  const sources = p.store.getDoc<KnowledgeSource[]>("knowledge") ?? seedKnowledge();
  const glossary = normalizeGlossaryDoc(p.store.getDoc("outputGlossary"));

  return buildStudyModel({
    projectName: String(p.project.name ?? "TUTREX Project"),
    projectId: String(p.project.projectId ?? "unknown"),
    phase: p.store.getMeta("phase") ?? "setup",
    generatedAt: nowIso(),
    sourceSeq: p.store.lastEventSeq(),
    scope: p.scope,
    tasks,
    events,
    decisions,
    findings: p.store.listFindings().map((f) => f as unknown as Finding),
    links: p.store.listLinks().map((l) => l as unknown as FindingLink),
    hypotheses: p.store.getDoc<Hypothesis[]>("hypotheses") ?? [],
    coverage: coverageRaw.map((d) => ({
      id: String(d.id ?? ""),
      domain: String(d.domain ?? ""),
      status: String(d.status ?? "not-reviewed"),
      priority: typeof d.priority === "number" ? d.priority : 3,
      remainingWork: String(d.remainingWork ?? ""),
      evidenceRefs: Array.isArray(d.evidenceRefs) ? d.evidenceRefs.map(String) : [],
      relatedFindings: Array.isArray(d.relatedFindings) ? d.relatedFindings.map(String) : [],
    })),
    appMap: p.store.getDoc<Record<string, unknown>>("applicationMap") ?? null,
    learning: loadLearning(p),
    knowledge: sources.map((s) => ({
      id: s.id, title: s.title, publisher: s.publisher, trust: s.trust, lastVerifiedAt: s.lastVerifiedAt,
    })),
    glossary: glossary.entries.map((g) => ({ term: g.term, arabic: g.arabicEquivalent, definition: g.definition })),
    compare,
  });
}

function quizFor(ctx: CmdCtx, model: StudyModel, lang: StudyLang, narrative?: StudyNarrative) {
  return [...(narrative?.quiz ?? []), ...(has(ctx, "no-quiz") ? [] : deterministicQuiz(model, lang))];
}

/**
 * `tutrex study generate` — the deterministic half of `/study`.
 * Builds a single-file educational HTML journey from recorded state only.
 * The Agent enriches it via --narrative <file.json> (validated in study.ts);
 * the renderer itself never trusts narrative content over the model.
 */
export function cmdStudyGenerate(ctx: CmdCtx): void {
  withProject((p) => {
    const { lang, level } = resolveStudyPrefs(ctx, p);
    const taskFilter = opt(ctx, "task");
    const narrative = loadNarrative(p, ctx);
    const compare = loadCompare(p, ctx);
    const model = buildModel(p, taskFilter, compare);
    const quiz = quizFor(ctx, model, lang, narrative);
    const html = renderStudyHtml(model, {
      lang,
      level,
      narrative,
      quiz,
      sanitizeForSharing: has(ctx, "sanitize-for-sharing"),
    });

    const date = model.generatedAt.slice(0, 10);
    const outRaw = opt(ctx, "out") ?? path.join(".tutrex", "reports", "study", `study-${date}-${model.sourceSeq}.html`);
    const resolved = path.isAbsolute(outRaw) ? outRaw : path.join(p.projectDir, outRaw);
    atomicWriteFile(resolved, html);

    const manifestPath = resolved.endsWith(".html")
      ? `${resolved.slice(0, -".html".length)}.manifest.json`
      : `${resolved}.manifest.json`;
    const manifest = {
      type: "tutrex-study",
      version: 1,
      generatedAt: model.generatedAt,
      sourceSeq: model.sourceSeq,
      lang,
      level,
      taskFilter: taskFilter ?? null,
      compareSourceSeq: compare?.sourceSeq ?? null,
      sanitizeForSharing: has(ctx, "sanitize-for-sharing"),
      narrative: narrative !== undefined,
      concepts: narrative?.concepts.length ?? 0,
      quizCount: quiz.length,
      counts: model.counts,
      recordQualityScore: model.recordQuality.score,
      htmlSha256: sha256(html),
    };
    atomicWriteFile(manifestPath, JSON.stringify(manifest, null, 2) + "\n");

    p.store.recordEvent("StudyGenerated", {
      out: path.relative(p.projectDir, resolved),
      lang,
      level,
      quizCount: quiz.length,
      narrative: narrative !== undefined,
      compare: compare !== null,
      findingsConfirmed: model.counts.findingsConfirmed,
      cleanHunt: model.cleanHunt,
    });

    if (!has(ctx, "no-record")) {
      try {
        const doc = loadLearning(p);
        const updated = recordProgress(doc, `study:${path.basename(resolved)}`, "explained", {
          note: `study journey generated (lang=${lang}, quiz=${quiz.length} questions)`,
        });
        p.store.putDoc("learning", updated);
      } catch { /* explained-level delivery recording is best-effort, like explain-last */ }
    }

    if (ctx.json) {
      print(ctx, "", { out: resolved, manifest: manifestPath, lang, level, quizCount: quiz.length, counts: model.counts });
    } else {
      console.log(`Study generated: ${resolved}\n(lang=${lang} · level=${level} · ${quiz.length} quiz questions · ${model.counts.findingsConfirmed} confirmed finding(s) · manifest: ${manifestPath})`);
    }
  });
}

/**
 * `tutrex study context` — one bounded, curated pack for the Agent.
 * Instead of a dozen ad-hoc reads, the study-companion skill starts here:
 * timeline, gate verdicts, chains, coverage gaps, AppMap, the prioritized
 * learning queue, and a quiz blueprint derived from the real gaps.
 */
export function cmdStudyContext(ctx: CmdCtx): void {
  withProject((p) => {
    const { lang, level } = resolveStudyPrefs(ctx, p);
    const taskFilter = opt(ctx, "task");
    const model = buildModel(p, taskFilter, null);

    const shownEvents = model.events.slice(-200);
    const openCoverage = [...model.coverage]
      .filter((d) => ["not-reviewed", "planned", "in-progress", "unable-to-assess"].includes(d.status))
      .sort((a, b) => b.priority - a.priority || a.domain.localeCompare(b.domain))
      .map((d) => ({ id: d.id, domain: d.domain, status: d.status, priority: d.priority, remainingWork: d.remainingWork }));

    const angles: string[] = [];
    for (const k of model.graph.keystones.slice(0, 3)) angles.push(`keystone:${k.findingId}`);
    for (const q of model.learningQueue.slice(0, 6)) angles.push(`${q.kind}:${q.ref}`);
    for (const h of model.hypotheses.filter((x) => x.status === "rejected").slice(0, 3)) angles.push(`rejected-hypothesis:${h.id}`);
    if (model.graph.sensitiveChains > 0) angles.push(`sensitive-chains:${model.graph.sensitiveChains}`);

    const pack = redactValue({
      type: "tutrex-study-context",
      version: 1,
      generatedAt: model.generatedAt,
      sourceSeq: model.sourceSeq,
      lang,
      level,
      taskFilter: taskFilter ?? null,
      project: { name: model.projectName, id: model.projectId, phase: model.phase, scopeStatus: model.scopeStatus },
      summary: model.counts,
      cleanHunt: model.cleanHunt,
      timeline: {
        tasks: model.tasks,
        decisions: model.decisions,
        events: shownEvents,
        eventsTruncated: model.events.length > shownEvents.length,
      },
      findings: model.findings.map((fl) => ({
        id: fl.finding.id,
        title: fl.finding.title,
        status: fl.finding.status,
        severity: fl.finding.severity,
        asset: fl.finding.affectedAsset,
        gatePassed: fl.gatePassed,
        gateScore: fl.gateScore,
        gateMissing: fl.gateMissing,
        quality: `${fl.qualityMet}/${fl.qualityTotal}`,
        evidenceRefs: fl.finding.evidenceRefs,
        reproductionSteps: fl.finding.reproductionSteps,
        impact: fl.finding.impact,
        rootCause: fl.finding.rootCause ?? null,
        remediation: fl.finding.remediation,
        cwe: fl.finding.cwe ?? null,
        owasp: fl.finding.owasp ?? null,
      })),
      graph: {
        chains: model.graph.chains.map((ch) => ({
          path: ch.path, status: ch.status, combinedSeverityCandidate: ch.combinedSeverityCandidate,
          confidence: ch.confidence, reachable: ch.reachable, sensitive: ch.sensitive,
        })),
        keystones: model.graph.keystones,
        confirmedChains: model.graph.confirmedChains,
        candidateChains: model.graph.candidateChains,
        sensitiveChains: model.graph.sensitiveChains,
        pendingSuggestions: model.graph.pendingSuggestions,
      },
      hypotheses: model.hypotheses.map((h) => ({
        id: h.id, description: h.description, status: h.status, confidence: h.confidence,
        proposedValidation: h.proposedValidation, finalAssessment: h.finalAssessment ?? null,
      })),
      coverageGaps: openCoverage,
      appMap: {
        sections: model.appMapSections,
        unresolvedQuestions: model.unresolvedQuestions,
        assumptions: model.assumptions,
      },
      learningProgress: model.learningProgress,
      learningQueue: model.learningQueue,
      recordQuality: model.recordQuality,
      knowledge: model.knowledge,
      glossaryTerms: model.glossary.map((g) => ({ term: g.term, arabic: g.arabic ?? null })),
      quizBlueprint: {
        suggestedTotal: Math.max(10, Math.min(25, 8 + model.counts.tasksTotal)),
        distribution: { recall: "~30%", comprehension: "~30%", application: "~40%" },
        angles,
      },
      instructions: [
        "Teach only from this pack plus targeted CLI deep-dives; label background/example/recommendation honestly.",
        "Cover the learningQueue items as concepts or lab-plan entries; quiz angles first.",
        "Write narrative JSON per the study-companion skill, then run: tutrex study generate --narrative <file.json>",
        "Suspected findings stay suspected; examples are illustrative and never recorded events.",
      ],
    });

    if (ctx.json) {
      print(ctx, "", pack);
    } else {
      const c = model.counts;
      console.log(`Study context (event #${model.sourceSeq}): ${c.tasksCompleted}/${c.tasksTotal} tasks · ${c.findingsConfirmed} confirmed / ${c.findingsUnverified} unverified findings · ${c.coverageReviewed}/${c.coverageTotal} coverage reviewed · record quality ${model.recordQuality.score}/100`);
      console.log(`Learning queue (${model.learningQueue.length}): ${model.learningQueue.map((q) => `${q.kind}:${q.ref}`).join(", ") || "(none)"}`);
      console.log("Run with --json for the full Agent pack.");
    }
  });
}

/**
 * `tutrex study flashcards` — Anki TSV export for spaced repetition.
 * Cards come from the merged quiz (Agent + deterministic) plus narrative
 * concept cards when a narrative is supplied. Front/back/tags per line,
 * tab/newline-safe for direct Anki import.
 */
export function cmdStudyFlashcards(ctx: CmdCtx): void {
  withProject((p) => {
    const { lang } = resolveStudyPrefs(ctx, p);
    const narrative = loadNarrative(p, ctx);
    const model = buildModel(p, opt(ctx, "task"), null);
    const quiz = quizFor(ctx, model, lang, narrative);

    const tsvCell = (s: string): string => s.replace(/[\t\r]+/g, " ").replace(/\n/g, " ").trim();
    const rows: string[] = [];
    for (const q of quiz) {
      const answerText = typeof q.answer === "number" && q.choices ? (q.choices[q.answer] ?? String(q.answer)) : String(q.answer);
      const back = tsvCell(`${answerText}${q.explanation ? ` — ${q.explanation}` : ""}`);
      const tags = ["tutrex-study", "quiz", ...(q.difficulty ? [q.difficulty] : [])].join(" ");
      rows.push(`${tsvCell(q.question)}\t${back}\t${tags}`);
    }
    for (const cc of narrative?.concepts ?? []) {
      const back = tsvCell(`${cc.body}${cc.example ? ` Example: ${cc.example}` : ""}`);
      rows.push(`${tsvCell(`Teach-back: ${cc.title}`)}\t${back}\tutrex-study concept ${cc.label}`);
    }

    const date = model.generatedAt.slice(0, 10);
    const outRaw = opt(ctx, "out") ?? path.join(".tutrex", "reports", "study", `flashcards-${date}-${model.sourceSeq}.tsv`);
    const resolved = path.isAbsolute(outRaw) ? outRaw : path.join(p.projectDir, outRaw);
    atomicWriteFile(resolved, rows.join("\n") + (rows.length ? "\n" : ""));

    p.store.recordEvent("StudyFlashcardsExported", {
      out: path.relative(p.projectDir, resolved),
      cards: rows.length,
      narrative: narrative !== undefined,
    });

    if (ctx.json) {
      print(ctx, "", { out: resolved, cards: rows.length });
    } else {
      console.log(`Flashcards exported: ${resolved}\n(${rows.length} cards, Anki TSV — front / back / tags per line)`);
    }
  });
}

// ---------- Teach-back / oral exam ----------

interface TeachbackSession {
  type: "tutrex-teachback-session";
  version: 1;
  createdAt: string;
  sourceSeq: number;
  lang: StudyLang;
  level: StudyLevel;
  taskFilter: string | null;
  status: "active" | "graded";
  prompts: TeachbackPrompt[];
  results?: unknown;
}

function resolveProjectPath(p: ProjectContext, raw: string): string {
  return path.isAbsolute(raw) ? raw : path.join(p.projectDir, raw);
}

function parseCount(ctx: CmdCtx): number {
  const raw = opt(ctx, "count");
  if (raw === undefined) return 5;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 12) {
    throw new TutrexError(`--count must be an integer between 1 and 12 (got "${raw}")`, "E_VALIDATION");
  }
  return n;
}

/**
 * `tutrex study teachback start` — deterministic exam session plan.
 * Prompts/mustCover/traps/follow-ups derive from recorded state (keystones,
 * gate gaps, hypotheses, coverage, decisions, narrative concepts). The Agent
 * runs the conversation; this command only fixes the questions and rubric
 * anchors so grading stays comparable across sessions.
 */
export function cmdStudyTeachbackStart(ctx: CmdCtx): void {
  withProject((p) => {
    const { lang, level } = resolveStudyPrefs(ctx, p);
    const taskFilter = opt(ctx, "task");
    const narrative = loadNarrative(p, ctx);
    const model = buildModel(p, taskFilter, null);
    const prompts = buildTeachbackPrompts(model, { lang, count: parseCount(ctx), narrative });
    if (!prompts.length) {
      throw new TutrexError(
        "no teachable material recorded yet (no findings, hypotheses, decisions, coverage gaps, or narrative concepts) — record work first, then start a teach-back",
        "E_VALIDATION",
      );
    }
    const session: TeachbackSession = {
      type: "tutrex-teachback-session",
      version: 1,
      createdAt: model.generatedAt,
      sourceSeq: model.sourceSeq,
      lang,
      level,
      taskFilter: taskFilter ?? null,
      status: "active",
      prompts,
    };
    const date = model.generatedAt.slice(0, 10);
    const outRaw = opt(ctx, "out") ?? path.join(".tutrex", "study", `teachback-${date}-${model.sourceSeq}.json`);
    const resolved = resolveProjectPath(p, outRaw);
    atomicWriteFile(resolved, JSON.stringify(session, null, 2) + "\n");
    p.store.recordEvent("StudyTeachbackStarted", {
      session: path.relative(p.projectDir, resolved),
      prompts: prompts.length,
      lang,
    });

    if (ctx.json) {
      print(ctx, "", { session: resolved, prompts: prompts.length, ids: prompts.map((x) => x.id) });
    } else {
      console.log(`Teach-back session: ${resolved}\n${prompts.map((x) => `- ${x.id} [${x.kind}] ${x.ref}`).join("\n")}`);
    }
  });
}

/**
 * `tutrex study teachback grade --session <file> --results <results.json>`
 * Validates Agent-entered scores (0..3 per prompt), totals the session,
 * records honest learning progress (practiced/independent only with a
 * demonstrated summary, per learning.ts evidence rules), and stamps the
 * session file as graded. Re-grading a graded session is refused.
 */
export function cmdStudyTeachbackGrade(ctx: CmdCtx): void {
  withProject((p) => {
    const sessionRaw = opt(ctx, "session");
    if (!sessionRaw) throw new TutrexError("teachback grade requires --session <session.json>", "E_USAGE", EXIT.USAGE);
    const resultsRaw = opt(ctx, "results");
    if (!resultsRaw) throw new TutrexError("teachback grade requires --results <results.json>", "E_USAGE", EXIT.USAGE);
    const sessionPath = resolveProjectPath(p, sessionRaw);
    const resultsPath = resolveProjectPath(p, resultsRaw);
    for (const [label, fp] of [["session", sessionPath], ["results", resultsPath]] as const) {
      if (!fs.existsSync(fp)) throw new TutrexError(`${label} file not found: ${fp}`, "E_NOT_FOUND");
    }
    let session: TeachbackSession;
    let resultsParsed: unknown;
    try {
      session = JSON.parse(fs.readFileSync(sessionPath, "utf8")) as TeachbackSession;
      resultsParsed = JSON.parse(fs.readFileSync(resultsPath, "utf8")) as unknown;
    } catch (e) {
      throw new TutrexError(`invalid JSON in teachback file: ${(e as Error).message}`, "E_VALIDATION");
    }
    if (session.type !== "tutrex-teachback-session" || !Array.isArray(session.prompts)) {
      throw new TutrexError("session file is not a tutrex-teachback-session (start one with `tutrex study teachback start`)", "E_VALIDATION");
    }
    if (session.status === "graded") {
      throw new TutrexError(`teachback session already graded: ${sessionPath} (start a new session to re-examine)`, "E_CONFLICT", EXIT.CONFLICT);
    }
    const items = validateTeachbackResults(resultsParsed, session.prompts);
    const promptById = new Map(session.prompts.map((x) => [x.id, x]));
    const totalScore = items.reduce((a, i) => a + i.score, 0);
    const maxScore = session.prompts.length * 3;

    const recordedTopics: string[] = [];
    const warnings: string[] = [];
    if (!has(ctx, "no-record")) {
      let doc = loadLearning(p);
      for (const item of items) {
        if (item.score < 1 && !item.progressLevel) continue;
        const prompt = promptById.get(item.id);
        if (!prompt) continue;
        const topicRef = prompt.ref.length <= 60 ? prompt.ref : `${prompt.kind}:${item.id}`;
        const topic = `teachback:${topicRef}`;
        const level = item.progressLevel ?? "explained";
        try {
          doc = recordProgress(doc, topic, level, {
            evidenceRef: `teachback:${path.basename(sessionPath)}#${item.id}`,
            note: item.demonstratedSummary ?? `teach-back prompt ${item.id} scored ${item.score}/3`,
          });
          recordedTopics.push(topic);
        } catch (e) {
          warnings.push(`${item.id}: ${(e as Error).message}`);
        }
      }
      p.store.putDoc("learning", doc);
    }

    session.status = "graded";
    session.results = {
      gradedAt: nowIso(),
      totalScore,
      maxScore,
      items,
      recordedTopics,
      warnings,
    };
    atomicWriteFile(sessionPath, JSON.stringify(session, null, 2) + "\n");
    p.store.recordEvent("StudyTeachbackGraded", {
      session: path.relative(p.projectDir, sessionPath),
      totalScore,
      maxScore,
      recordedTopics: recordedTopics.length,
    });

    if (ctx.json) {
      print(ctx, "", { session: sessionPath, totalScore, maxScore, recordedTopics, warnings });
    } else {
      console.log(`Teach-back graded: ${totalScore}/${maxScore} (${sessionPath})`);
      if (recordedTopics.length) console.log(`Progress recorded: ${recordedTopics.join(", ")}`);
      for (const w of warnings) console.log(`warning: ${w}`);
    }
  });
}
