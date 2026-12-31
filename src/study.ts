import { TutrexError, asRecord } from "./errors.js";
import { redactSecrets } from "./redact.js";
import {
  APPMAP_SECTIONS, evaluateFindingGate, reportQualityScorecard,
  type Finding, type FindingLink, type Hypothesis,
} from "./intel.js";
import { analyzeFindingGraph, type GraphAnalysis } from "./chains.js";
import type { ScopeConfig } from "./scope.js";
import type { LearningDoc } from "./learning.js";

/**
 * Study Journey model — deterministic core for `/study`.
 *
 * The CLI builds this model ONLY from recorded project state (journal events,
 * tasks, decisions, hypotheses, findings+links, coverage, AppMap, learning
 * progress). The Agent may enrich the rendered file with a validated
 * narrative (concepts, examples, lessons, quiz) via `--narrative`, but the
 * narrative can never change computed counts, promote a suspected finding,
 * or invent untracked history: illustrative examples must be labelled as such.
 */

export const STUDY_LANGUAGES = ["ar-en-terms", "ar", "en", "mixed"] as const;
export type StudyLang = (typeof STUDY_LANGUAGES)[number];
export type StudyLevel = "beginner" | "intermediate" | "advanced" | "expert";
export const STUDY_LEVELS: StudyLevel[] = ["beginner", "intermediate", "advanced", "expert"];

export const PHASE_ORDER = ["setup", "recon", "mapping", "assessment", "validation", "reporting", "retest"] as const;

export interface StudyTask {
  id: string;
  objective: string;
  phase: string | null;
  status: string;
  completionCriteria?: string | null;
  artifacts: string[];
  createdAt: string;
  updatedAt: string;
}

export interface StudyEvent {
  seq: number;
  type: string;
  at: string;
  taskId: string | null;
  /** Compact, already-safe summary of the recorded payload. */
  bits: string;
}

export interface StudyDecision {
  title: string;
  rationale: string;
  at: string;
}

export interface CoverageRow {
  id: string;
  domain: string;
  status: string;
  priority: number;
  remainingWork: string;
  evidenceRefs: string[];
  relatedFindings: string[];
}

export interface FindingLesson {
  finding: Finding;
  gatePassed: boolean;
  gateScore: number;
  gateMissing: string[];
  qualityMet: number;
  qualityTotal: number;
}

export interface StudyCounts {
  tasksTotal: number;
  tasksCompleted: number;
  events: number;
  decisions: number;
  findingsTotal: number;
  findingsConfirmed: number;
  findingsUnverified: number;
  hypothesesTotal: number;
  hypothesesRejected: number;
  coverageTotal: number;
  coverageReviewed: number;
  coverageOpen: number;
}

export interface KnowledgeRef {
  id: string;
  title: string;
  publisher: string;
  trust?: string;
  lastVerifiedAt?: string;
}

export interface GlossaryRef {
  term: string;
  arabic?: string;
  definition?: string;
}

/** One prioritized, evidence-backed next learning action (deterministic). */
export interface LearningQueueItem {
  kind: "coverage-gap" | "gate-gap" | "hypothesis-open" | "practice-topic" | "record-gap";
  ref: string;
  reason: string;
  labSuggestion: string;
  priority: number; // higher = sooner
}

export interface StudyCompareSummary {
  generatedAt: string;
  sourceSeq: number;
  counts: Partial<StudyCounts>;
  recordQualityScore: number;
}

export interface StudyModel {
  projectName: string;
  projectId: string;
  phase: string;
  generatedAt: string;
  sourceSeq: number;
  scopeStatus: string;
  authorizedTargets: string[];
  tasks: StudyTask[];
  events: StudyEvent[];
  decisions: StudyDecision[];
  findings: FindingLesson[];
  graph: GraphAnalysis;
  hypotheses: Hypothesis[];
  coverage: CoverageRow[];
  learningProgress: LearningDoc["progress"];
  counts: StudyCounts;
  /** True when nothing reached confirmed/validated — a clean hunt is still a lesson. */
  cleanHunt: boolean;
  /** 0..100 transparent record-quality score (see buildStudyModel). */
  recordQuality: { score: number; tasksWithCriteria: number; tasksWithArtifacts: number; gaps: string[] };
  /** Terms replaced by example.test in --sanitize-for-sharing mode. */
  sensitiveTerms: string[];
  /** Application Map summary (section -> entry labels; sensitive flagged). */
  appMapSections: Array<{ section: string; entries: Array<{ label: string; sensitive: boolean }> }>;
  unresolvedQuestions: string[];
  assumptions: string[];
  knowledge: KnowledgeRef[];
  glossary: GlossaryRef[];
  /** Prioritized next learning actions, computed from real gaps. */
  learningQueue: LearningQueueItem[];
  /** Previous study manifest summary, when --compare was given. */
  compare: StudyCompareSummary | null;
}

const RECORD_GAP_SUGGESTIONS: Record<string, string> = {
  "no-decisions-recorded": "Record why with `tutrex decisions append` at decision time; the next study teaches from it.",
  "tasks-missing-completion-criteria": "Give each task completion criteria up front (`tasks create --completion-criteria`).",
  "no-task-artifacts": "Attach sanitized artifacts when completing tasks (`tasks complete --artifact`).",
  "no-journal-events": "Journal material steps as they happen (`journal append`), not from memory later.",
  "unverified-findings-awaiting-evidence-gate": "Close the gate loop in a lab: capture evidence, reproduction, and impact per suspected finding.",
};

export function buildLearningQueue(input: {
  findings: FindingLesson[];
  hypotheses: Hypothesis[];
  coverage: CoverageRow[];
  learningProgress: LearningDoc["progress"];
  recordGaps: string[];
}): LearningQueueItem[] {
  const queue: LearningQueueItem[] = [];
  for (const fl of input.findings) {
    if (!["observed", "suspected"].includes(fl.finding.status)) continue;
    const mustMissing = fl.gateMissing.filter((m) => ["evidence", "reproducibility", "impact", "scope"].includes(m));
    if (!fl.gateMissing.length) continue;
    queue.push({
      kind: "gate-gap",
      ref: fl.finding.id,
      reason: `evidence gate missing: ${fl.gateMissing.join(", ")}`,
      labSuggestion: mustMissing.length
        ? `In a lab, reproduce ${fl.finding.id} and capture the missing ${mustMissing.join(", ")} evidence before any promotion.`
        : `In a lab, strengthen ${fl.finding.id} documentation (severity rationale/remediation) to clear the gate.`,
      priority: fl.gateMissing.includes("evidence") ? 9 : 8,
    });
  }
  for (const d of input.coverage) {
    if (!["not-reviewed", "unable-to-assess"].includes(d.status) || d.priority < 4) continue;
    queue.push({
      kind: "coverage-gap",
      ref: d.id,
      reason: `${d.domain} is ${d.status} (priority ${d.priority}/5)`,
      labSuggestion: `Plan a focused lab pass over ${d.domain}${d.remainingWork ? `: ${d.remainingWork}` : ""}.`,
      priority: Math.min(9, d.priority + 3),
    });
  }
  for (const h of input.hypotheses) {
    if (h.status !== "needs-evidence" && h.status !== "investigating") continue;
    queue.push({
      kind: "hypothesis-open",
      ref: h.id,
      reason: `hypothesis ${h.status} (confidence ${h.confidence})`,
      labSuggestion: h.proposedValidation || "Design the validation experiment in a lab and record its criteria first.",
      priority: h.status === "needs-evidence" ? 7 : 6,
    });
  }
  for (const p of input.learningProgress) {
    if (p.level !== "explained") continue;
    queue.push({
      kind: "practice-topic",
      ref: p.topic,
      reason: "recorded at explained only — not yet demonstrated by you",
      labSuggestion: `Practice ${p.topic} hands-on in a training environment and record it with evidence.`,
      priority: 5,
    });
  }
  for (const gap of input.recordGaps) {
    queue.push({
      kind: "record-gap",
      ref: gap,
      reason: "record-quality gap in this engagement",
      labSuggestion: RECORD_GAP_SUGGESTIONS[gap] ?? "Improve journal coverage for the next engagement.",
      priority: 4,
    });
  }
  return queue.sort((a, b) => b.priority - a.priority || a.ref.localeCompare(b.ref)).slice(0, 12);
}

function summarizeAppMap(appMap: Record<string, unknown> | null | undefined): StudyModel["appMapSections"] {
  if (!appMap) return [];
  const out: StudyModel["appMapSections"] = [];
  for (const section of APPMAP_SECTIONS) {
    const raw = appMap[section];
    if (!Array.isArray(raw) || !raw.length) continue;
    const entries = raw.slice(0, 30).map((e) => {
      const rec = (e && typeof e === "object") ? e as Record<string, unknown> : {};
      const label = String(rec.name ?? rec.id ?? rec.component ?? rec.componentId ?? section);
      const sens = String(rec.sensitivity ?? "").toLowerCase();
      const sensitive = sens === "critical" || sens === "high" || (section === "dataCategories" && sens !== "normal");
      return { label, sensitive };
    });
    out.push({ section, entries });
  }
  return out;
}

export function buildStudyModel(input: {
  projectName: string;
  projectId: string;
  phase: string;
  generatedAt: string;
  sourceSeq: number;
  scope: ScopeConfig | null;
  tasks: StudyTask[];
  events: StudyEvent[];
  decisions: StudyDecision[];
  findings: Finding[];
  links: FindingLink[];
  hypotheses: Hypothesis[];
  coverage: CoverageRow[];
  appMap?: Record<string, unknown> | null;
  learning: LearningDoc;
  knowledge?: KnowledgeRef[];
  glossary?: GlossaryRef[];
  compare?: StudyCompareSummary | null;
}): StudyModel {
  const allFindings = input.findings;
  const findings: FindingLesson[] = allFindings.map((finding) => {
    const gate = evaluateFindingGate(finding, input.scope, allFindings);
    const scorecard = reportQualityScorecard(finding, gate);
    return {
      finding,
      gatePassed: gate.passed,
      gateScore: gate.score,
      gateMissing: gate.missing,
      qualityMet: scorecard.reduce((a, c) => a + c.score, 0),
      qualityTotal: scorecard.length,
    };
  });
  const confirmed = allFindings.filter((f) => ["confirmed", "validated"].includes(f.status)).length;
  const unverified = allFindings.filter((f) => ["observed", "suspected"].includes(f.status)).length;
  const reviewed = input.coverage.filter((d) => ["reviewed", "partially-reviewed"].includes(d.status)).length;
  const tasksWithCriteria = input.tasks.filter((t) => t.completionCriteria && String(t.completionCriteria).trim()).length;
  const tasksWithArtifacts = input.tasks.filter((t) => t.artifacts.length > 0).length;

  // Transparent record-quality score: the study file is only as strong as the
  // journal behind it. No hidden weighting — gaps are listed verbatim.
  const gaps: string[] = [];
  if (input.decisions.length === 0) gaps.push("no-decisions-recorded");
  if (input.tasks.length > 0 && tasksWithCriteria < input.tasks.length) gaps.push("tasks-missing-completion-criteria");
  if (input.tasks.length > 0 && tasksWithArtifacts === 0) gaps.push("no-task-artifacts");
  if (input.events.length === 0) gaps.push("no-journal-events");
  if (unverified > 0) gaps.push("unverified-findings-awaiting-evidence-gate");
  const qualityParts: number[] = [];
  if (input.tasks.length > 0) {
    qualityParts.push((tasksWithCriteria / input.tasks.length) * 40);
    qualityParts.push((tasksWithArtifacts / input.tasks.length) * 30);
  }
  qualityParts.push(Math.min(1, input.decisions.length / 3) * 20);
  qualityParts.push(Math.min(1, input.events.length / 10) * 10);
  const recordScore = Math.round(qualityParts.reduce((a, b) => a + b, 0));

  const authorizedTargets = (input.scope?.authorized ?? []).map((r) => r.target);
  const sensitiveTerms = [...new Set([
    ...authorizedTargets,
    ...allFindings.map((f) => f.affectedAsset),
    ...allFindings.map((f) => f.endpoint ?? ""),
  ])].filter((t) => typeof t === "string" && t.trim().length >= 4);

  return {
    projectName: input.projectName,
    projectId: input.projectId,
    phase: input.phase,
    generatedAt: input.generatedAt,
    sourceSeq: input.sourceSeq,
    scopeStatus: input.scope?.authorization.status ?? "unknown",
    authorizedTargets,
    tasks: [...input.tasks].sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    events: [...input.events].sort((a, b) => a.seq - b.seq),
    decisions: input.decisions,
    findings,
    graph: analyzeFindingGraph(allFindings, input.links, { appMap: input.appMap ?? null }),
    hypotheses: input.hypotheses,
    coverage: input.coverage,
    learningProgress: input.learning.progress,
    counts: {
      tasksTotal: input.tasks.length,
      tasksCompleted: input.tasks.filter((t) => t.status === "completed").length,
      events: input.events.length,
      decisions: input.decisions.length,
      findingsTotal: allFindings.length,
      findingsConfirmed: confirmed,
      findingsUnverified: unverified,
      hypothesesTotal: input.hypotheses.length,
      hypothesesRejected: input.hypotheses.filter((h) => h.status === "rejected").length,
      coverageTotal: input.coverage.length,
      coverageReviewed: reviewed,
      coverageOpen: input.coverage.filter((d) => ["not-reviewed", "planned", "in-progress", "unable-to-assess"].includes(d.status)).length,
    },
    cleanHunt: confirmed === 0,
    recordQuality: { score: recordScore, tasksWithCriteria, tasksWithArtifacts, gaps },
    sensitiveTerms,
    appMapSections: summarizeAppMap(input.appMap ?? null),
    unresolvedQuestions: Array.isArray(input.appMap?.unresolvedQuestions)
      ? (input.appMap.unresolvedQuestions as unknown[]).map(String).filter(Boolean).slice(0, 20)
      : [],
    assumptions: Array.isArray(input.appMap?.assumptions)
      ? (input.appMap.assumptions as unknown[]).map(String).filter(Boolean).slice(0, 20)
      : [],
    knowledge: input.knowledge ?? [],
    glossary: input.glossary ?? [],
    learningQueue: buildLearningQueue({
      findings,
      hypotheses: input.hypotheses,
      coverage: input.coverage,
      learningProgress: input.learning.progress,
      recordGaps: gaps,
    }),
    compare: input.compare ?? null,
  };
}

// ---------- Agent narrative (validated, never authoritative over records) ----------

export type NarrativeLabel = "recorded" | "background" | "example" | "recommendation";

export interface NarrativeConcept {
  title: string;
  body: string;
  example?: string;
  label: NarrativeLabel;
}

export interface StudyQuizItem {
  question: string;
  choices?: string[];
  /** Correct answer text, or (when choices exist) its index as authored. */
  answer: string | number;
  explanation?: string;
  difficulty?: string;
}

export interface StudyNarrative {
  title?: string;
  intro?: string;
  concepts: NarrativeConcept[];
  lessons: string[];
  misconceptions: string[];
  labPlan: string[];
  quiz: StudyQuizItem[];
}

const NARRATIVE_LABELS: NarrativeLabel[] = ["recorded", "background", "example", "recommendation"];
const QUIZ_DIFFICULTIES = ["beginner", "intermediate", "advanced", "expert", "recall", "comprehension", "application", "scenario"];

function cleanStr(v: unknown, max: number, where: string): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (s.length > max) throw new TutrexError(`${where} exceeds ${max} characters`, "E_VALIDATION");
  return redactSecrets(s);
}

function strList(v: unknown, maxItems: number, maxLen: number, where: string): string[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new TutrexError(`${where} must be an array of strings`, "E_VALIDATION");
  if (v.length > maxItems) throw new TutrexError(`${where} has more than ${maxItems} items`, "E_VALIDATION");
  return v.map((x, i) => {
    const s = cleanStr(x, maxLen, `${where}[${i}]`);
    if (!s) throw new TutrexError(`${where}[${i}] must be a non-empty string`, "E_VALIDATION");
    return s;
  });
}

/**
 * Validate an Agent-authored narrative JSON file. This is the writeup layer:
 * the Agent explains in its own style with examples, but every item is bounded,
 * secret-redacted, and structurally checked before the deterministic renderer
 * touches it. Counts/statuses in the HTML always come from the model, never
 * from the narrative.
 */
export function validateStudyNarrative(raw: unknown): StudyNarrative {
  const rec = asRecord(raw, "study narrative");
  const conceptsRaw = rec.concepts === undefined ? [] : rec.concepts;
  if (!Array.isArray(conceptsRaw)) throw new TutrexError("narrative.concepts must be an array", "E_VALIDATION");
  if (conceptsRaw.length > 40) throw new TutrexError("narrative.concepts has more than 40 items", "E_VALIDATION");
  const concepts: NarrativeConcept[] = conceptsRaw.map((c, i) => {
    const cr = asRecord(c, `narrative.concepts[${i}]`);
    const title = cleanStr(cr.title, 200, `narrative.concepts[${i}].title`);
    const body = cleanStr(cr.body, 6000, `narrative.concepts[${i}].body`);
    if (!title) throw new TutrexError(`narrative.concepts[${i}].title is required`, "E_VALIDATION");
    if (!body) throw new TutrexError(`narrative.concepts[${i}].body is required`, "E_VALIDATION");
    const labelRaw = typeof cr.label === "string" ? cr.label : "background";
    if (!(NARRATIVE_LABELS as string[]).includes(labelRaw)) {
      throw new TutrexError(`narrative.concepts[${i}].label must be one of ${NARRATIVE_LABELS.join(", ")}`, "E_VALIDATION");
    }
    const example = cr.example === undefined ? undefined : cleanStr(cr.example, 3000, `narrative.concepts[${i}].example`);
    return { title, body, ...(example ? { example } : {}), label: labelRaw as NarrativeLabel };
  });

  const quizRaw = rec.quiz === undefined ? [] : rec.quiz;
  if (!Array.isArray(quizRaw)) throw new TutrexError("narrative.quiz must be an array", "E_VALIDATION");
  if (quizRaw.length > 60) throw new TutrexError("narrative.quiz has more than 60 items", "E_VALIDATION");
  const quiz: StudyQuizItem[] = quizRaw.map((q, i) => {
    const qr = asRecord(q, `narrative.quiz[${i}]`);
    const question = cleanStr(qr.question, 1000, `narrative.quiz[${i}].question`);
    if (!question) throw new TutrexError(`narrative.quiz[${i}].question is required`, "E_VALIDATION");
    const choices = qr.choices === undefined ? undefined : strList(qr.choices, 6, 300, `narrative.quiz[${i}].choices`);
    if (choices !== undefined && choices.length < 2) throw new TutrexError(`narrative.quiz[${i}].choices needs at least 2 options`, "E_VALIDATION");
    let answer: string | number;
    if (typeof qr.answer === "number") {
      if (!Number.isInteger(qr.answer) || qr.answer < 0 || (choices !== undefined && qr.answer >= choices.length)) {
        throw new TutrexError(`narrative.quiz[${i}].answer index is out of range`, "E_VALIDATION");
      }
      answer = qr.answer;
    } else {
      answer = cleanStr(qr.answer, 1000, `narrative.quiz[${i}].answer`);
      if (!answer) throw new TutrexError(`narrative.quiz[${i}].answer is required (every study question needs a checked answer key)`, "E_VALIDATION");
    }
    const explanation = qr.explanation === undefined ? undefined : cleanStr(qr.explanation, 2000, `narrative.quiz[${i}].explanation`);
    const difficulty = typeof qr.difficulty === "string" && qr.difficulty.trim() ? qr.difficulty.trim() : undefined;
    if (difficulty !== undefined && !QUIZ_DIFFICULTIES.includes(difficulty)) {
      throw new TutrexError(`narrative.quiz[${i}].difficulty must be one of ${QUIZ_DIFFICULTIES.join(", ")}`, "E_VALIDATION");
    }
    return {
      question,
      ...(choices !== undefined ? { choices } : {}),
      answer,
      ...(explanation ? { explanation } : {}),
      ...(difficulty ? { difficulty } : {}),
    };
  });

  const title = rec.title === undefined ? undefined : cleanStr(rec.title, 200, "narrative.title");
  const intro = rec.intro === undefined ? undefined : cleanStr(rec.intro, 6000, "narrative.intro");
  return {
    ...(title ? { title } : {}),
    ...(intro ? { intro } : {}),
    concepts,
    lessons: strList(rec.lessons, 30, 1000, "narrative.lessons"),
    misconceptions: strList(rec.misconceptions, 30, 1000, "narrative.misconceptions"),
    labPlan: strList(rec.labPlan, 30, 1000, "narrative.labPlan"),
    quiz,
  };
}

// ---------- Deterministic quiz (always available, even without an Agent) ----------

export function deterministicQuiz(model: StudyModel, lang: StudyLang): StudyQuizItem[] {
  const ar = lang !== "en";
  const c = model.counts;
  const items: StudyQuizItem[] = [];
  const add = (question: string, answer: string, explanation: string, difficulty = "recall") => {
    items.push({ question, answer, explanation, difficulty });
  };

  if (ar) {
    add("كم finding وصل لحالة confirmed/validated في هذا المشروع؟ وليه الرقم ده مهم منفصلاً عن الـ suspected؟",
      `${c.findingsConfirmed} confirmed/validated (من ${c.findingsTotal} total، و${c.findingsUnverified} لسه unverified)`,
      "الـ suspected ملاحظات لم تمر بعد بـ evidence gate؛ عدّها كثغرات مؤكدة يضخّم النتيجة ويكسر مصداقية التقرير.");
    add("إيه الفرق الجوهري بين finding بحالة suspected وآخر confirmed؟",
      "الـ confirmed عدّى evidence gate: scope + reproduction + evidence + impact موثقين وقابلين لإعادة الإنتاج",
      "من غير evidence قابلة لإعادة التشغيل، الاكتشاف يفضل فرضية — مهما بدا مقنعاً.");
    const topOpen = [...model.coverage].filter((d) => d.status === "not-reviewed").sort((a, b) => b.priority - a.priority)[0];
    if (topOpen) {
      add(`أي coverage domain لسه not-reviewed عنده أعلى priority حالياً؟`,
        `${topOpen.domain} (priority ${topOpen.priority}/5)`,
        "ترتيب الـ coverage حسب الأولوية يمنع الجري الأعمى على checklist كاملة قبل فهم التطبيق.");
    }
    if (c.hypothesesRejected > 0) {
      const ids = model.hypotheses.filter((h) => h.status === "rejected").map((h) => h.id).join(", ");
      add("أي hypotheses اترفضت (rejected) في الرحلة دي؟ واترفضت ليه غالباً؟",
        ids,
        "الفرضية المرفوضة معرفة سلبية موثقة: تخبرك أن الدليل المناقض موجود، فلا تعيد اختبار نفس المسار بلا سبب جديد.");
    }
    add(`من ${c.tasksTotal} مهمة مسجلة، كام واحدة اكتملت؟ وإيه معنى completeness criteria أصلاً؟`,
      `${c.tasksCompleted} اكتملت من ${c.tasksTotal}`,
      "completion criteria هي العقد اللي يخلي إكمال المهمة قراراً موثقاً مش انطباعاً — وبدونها جودة التسجيل تنزل.");
    if (model.recordQuality.gaps.length > 0) {
      add("إيه أبرز فجوة في جودة التسجيل (record quality) في الرحلة دي؟",
        model.recordQuality.gaps.join("، "),
        `درجة record quality الحالية ${model.recordQuality.score}/100 — الـ study file قوي بقدر قوة الـ journal خلفه.`);
    }
  } else {
    add("How many findings reached confirmed/validated status in this project, and why does that number matter separately from suspected ones?",
      `${c.findingsConfirmed} confirmed/validated (of ${c.findingsTotal} total; ${c.findingsUnverified} still unverified)`,
      "Suspected items have not passed the evidence gate yet; counting them as confirmed inflates results and breaks report credibility.");
    add("What is the essential difference between a suspected finding and a confirmed one?",
      "A confirmed finding passed the evidence gate: in-scope, reproduced, with evidence and impact recorded",
      "Without reproducible evidence, a discovery remains a hypothesis — however convincing it looks.");
    const topOpen = [...model.coverage].filter((d) => d.status === "not-reviewed").sort((a, b) => b.priority - a.priority)[0];
    if (topOpen) {
      add("Which not-reviewed coverage domain currently has the highest priority?",
        `${topOpen.domain} (priority ${topOpen.priority}/5)`,
        "Priority-ordered coverage prevents blindly sweeping a full checklist before understanding the application.");
    }
    if (c.hypothesesRejected > 0) {
      const ids = model.hypotheses.filter((h) => h.status === "rejected").map((h) => h.id).join(", ");
      add("Which hypotheses were rejected during this engagement, and why does that matter?",
        ids,
        "A rejected hypothesis is documented negative knowledge: contradicting evidence exists, so do not retest the same path without new reason.");
    }
    add(`Of ${c.tasksTotal} recorded tasks, how many completed? What is a completion criterion?`,
      `${c.tasksCompleted} of ${c.tasksTotal} completed`,
      "Completion criteria make task completion a recorded decision instead of an impression — without them, record quality drops.");
    if (model.recordQuality.gaps.length > 0) {
      add("What is the biggest record-quality gap in this engagement?",
        model.recordQuality.gaps.join(", "),
        `Current record-quality score: ${model.recordQuality.score}/100 — the study file is only as strong as the journal behind it.`);
    }
  }

  // Gap-driven questions (same in both languages; anchors are recorded refs):
  // the quiz adapts to THIS engagement's unfinished evidence work.
  const gateGap = model.findings.find((f) => ["observed", "suspected"].includes(f.finding.status) && f.gateMissing.length > 0);
  if (gateGap) {
    add(
      ar ? `الـ ${gateGap.finding.id} لسه suspected. إيه اللي ناقص بالتحديد في الـ evidence gate عشان يترقى؟`
        : `Finding ${gateGap.finding.id} is still suspected. What exactly is missing from the evidence gate for promotion?`,
      gateGap.gateMissing.join(", "),
      ar ? "كل عنصر ناقص هنا خطوة عملية: اجمع الدليل/أعد الإنتاج في lab وحدّث الـ finding — الترقية قرار بالدليل مش بالانطباع."
        : "Each missing item is an actionable step: reproduce in a lab, capture the evidence, update the finding — promotion is an evidence decision, not an impression.",
      "application",
    );
  }
  const openHyp = model.hypotheses.find((h) => h.status === "needs-evidence");
  if (openHyp) {
    add(
      ar ? `الفرضية ${openHyp.id} لسه needs-evidence. خطة التحقق المسجلة ليها إيه؟`
        : `Hypothesis ${openHyp.id} still needs evidence. What is its recorded validation plan?`,
      openHyp.proposedValidation || "(no validation plan recorded)",
      ar ? "لو الخطة مش مسجلة، دي أول فجوة تسجيل تتصلح قبل أي اختبار جديد."
        : "If no plan is recorded, that is the first recording gap to fix before new testing.",
      "application",
    );
  }
  return items;
}

// ---------- Teach-back / oral exam (Phase C) ----------

export type TeachbackKind = "teach-back" | "gate-judgement" | "coverage-plan" | "hypothesis-reasoning" | "decision-reasoning" | "counterexample";

export interface TeachbackPrompt {
  id: string;
  kind: TeachbackKind;
  ref: string;
  prompt: string;
  /** Facts the examiner must hear (paraphrase-tolerant; judged by the Agent, never by string match). */
  mustCover: string[];
  /** The plausible wrong answer to probe for. */
  misconceptionTrap: string;
  followUps: string[];
}

export type TeachbackScore = 0 | 1 | 2 | 3;

export interface TeachbackResultItem {
  id: string;
  /** 0 miss · 1 partial · 2 solid · 3 excellent (answer + transfer/counterexample). */
  score: TeachbackScore;
  feedback: string;
  misconceptions: string[];
  progressLevel?: "explained" | "practiced" | "independent";
  /** Required when progressLevel is practiced/independent: how the user demonstrated it. */
  demonstratedSummary?: string;
}

const TB_FOLLOWUPS: Record<TeachbackKind, { ar: string[]; en: string[] }> = {
  "teach-back": {
    ar: ["اربطه بمرجع مسجل من رحلتنا (F-/H-/قرار)؟", "إيه المثال المضاد اللي يكسر شرحك ده؟"],
    en: ["Tie it to a recorded ref from our journey (F-/H-/decision)?", "What counterexample would break your explanation?"],
  },
  "gate-judgement": {
    ar: ["إيه أرخص دليل تجريبي ممكن يجمع العنصر الناقص ده في lab؟", "لو الدليل ده مستحيل، الحالة الصحيحة تفضل إيه وليه؟"],
    en: ["What is the cheapest lab evidence that closes this gap?", "If that evidence is impossible, what status stays correct and why?"],
  },
  "coverage-plan": {
    ar: ["إيه أول خطوة عملية في lab للـ domain ده؟", "إيه اللي «اتغطى» هنا مش هيعنيه أبداً؟"],
    en: ["What is the first practical lab step for this domain?", "What would 'covered' NOT mean here?"],
  },
  "hypothesis-reasoning": {
    ar: ["إيه الدليل المناقض اللي لو لقيته يغيّر رأيك؟", "الفرضية دي علمتنا إيه عن التطبيق؟"],
    en: ["What contradicting evidence would change your mind?", "What did this hypothesis teach us about the application?"],
  },
  "decision-reasoning": {
    ar: ["إيه البديل الأقوى اللي اترفض، وليه؟", "إيه المعلومة اللي لو ظهرت تخلّي القرار ده غلط؟"],
    en: ["What was the strongest rejected alternative, and why?", "What new information would make this decision wrong?"],
  },
  "counterexample": {
    ar: ["إيه الفرق بين الإشارة دي وحالة مؤكدة فعلاً من حيث الـ scope والدليل؟", "إمتى الإشارة المشابهة تبقى vulnerability حقيقية؟"],
    en: ["How does that signal differ from a truly confirmed case in scope and evidence?", "When would a similar signal become a real vulnerability?"],
  },
};

/**
 * Build an oral-exam prompt set from recorded state. Prompts are anchored to
 * keystone findings, evidence-gate gaps, rejected/open hypotheses, top
 * coverage gaps, recorded decisions, and (when supplied) narrative concepts —
 * each with paraphrase-tolerant mustCover points an Agent examiner checks
 * semantically. A counterexample prompt is included whenever a confirmed
 * finding exists, because transfer is what separates recall from mastery.
 */
export function buildTeachbackPrompts(model: StudyModel, opts: {
  lang: StudyLang;
  count?: number;
  narrative?: StudyNarrative;
}): TeachbackPrompt[] {
  const ar = opts.lang !== "en";
  const count = Math.max(1, Math.min(12, opts.count ?? 5));
  const byId = new Map(model.findings.map((f) => [f.finding.id, f]));
  const candidates: Array<Omit<TeachbackPrompt, "id">> = [];
  const push = (kind: TeachbackKind, ref: string, prompt: string, mustCover: string[], trapAr: string, trapEn: string) => {
    candidates.push({
      kind, ref, prompt, mustCover: mustCover.map((m) => redactSecrets(m)).filter(Boolean),
      misconceptionTrap: ar ? trapAr : trapEn, followUps: TB_FOLLOWUPS[kind][ar ? "ar" : "en"],
    });
  };

  for (const cc of (opts.narrative?.concepts ?? []).slice(0, 2)) {
    push("teach-back", cc.title,
      ar ? `اشرح بكلامك مفهوم «${cc.title}» كمدرّب، واربطه برحلتنا ومثال توضيحي من عندك.`
        : `Teach back "${cc.title}" in your own words, tie it to our journey, and give an illustrative example of your own.`,
      [cc.title, `label: ${cc.label}`],
      "Repeating the study file's wording instead of explaining the mechanism.",
      "Repeating the study file's wording instead of explaining the mechanism.");
  }

  for (const k of model.graph.keystones.slice(0, 2)) {
    const fl = byId.get(k.findingId);
    if (!fl) continue;
    push("teach-back", k.findingId,
      ar ? `اشرح بكلامك ليه إصلاح ${k.findingId} بالذات بيكسر أكبر عدد من الـ chains، وليه مكانه في الخريطة مهم.`
        : `Explain in your own words why fixing ${k.findingId} breaks the most chains, and what its graph position tells us.`,
      [`${k.findingId}: ${fl.finding.title}`, `chains affected: ${k.chains}`, fl.gatePassed ? "evidence gate: passed" : "evidence gate: NOT passed"],
      "Keystone = highest severity. (Actually: leverage across chains, not severity alone.)",
      "Keystone = highest severity. (Actually: leverage across chains, not severity alone.)");
  }

  const gateGap = model.learningQueue.find((q) => q.kind === "gate-gap");
  if (gateGap) {
    const fl = byId.get(gateGap.ref);
    push("gate-judgement", gateGap.ref,
      ar ? `${gateGap.ref} لسه suspected. اشرح ليه ما يترقاش confirmed دلوقتي، وإيه اللي ناقص بالظبط في الـ evidence gate.`
        : `${gateGap.ref} is still suspected. Explain why it must not be promoted yet, and exactly what the evidence gate is missing.`,
      [gateGap.ref, ...(fl?.gateMissing ?? [])],
      "Suspected with a convincing story is effectively confirmed.",
      "Suspected with a convincing story is effectively confirmed.");
  }

  const rejected = model.hypotheses.find((h) => h.status === "rejected");
  if (rejected) {
    push("hypothesis-reasoning", rejected.id,
      ar ? `اشرح ليه الفرضية ${rejected.id} اترفضت، وإيه الدرس اللي ناخده عن التطبيق من رفضها.`
        : `Explain why hypothesis ${rejected.id} was rejected, and what lesson about the application its rejection teaches.`,
      [rejected.id, rejected.description, rejected.finalAssessment ?? "status: rejected"],
      "A rejected hypothesis is wasted work.",
      "A rejected hypothesis is wasted work.");
  } else {
    const open = model.hypotheses.find((h) => h.status === "needs-evidence" || h.status === "investigating");
    if (open) {
      push("hypothesis-reasoning", open.id,
        ar ? `الفرضية ${open.id} لسه ${open.status}. اشرح خطة التحقق وإيه الدليل اللي هيحسمها في lab.`
          : `Hypothesis ${open.id} is still ${open.status}. Explain its validation plan and the evidence that would settle it in a lab.`,
        [open.id, open.description, open.proposedValidation || "(no validation plan recorded)"],
        "Testing harder with the same plan is always the answer.",
        "Testing harder with the same plan is always the answer.");
    }
  }

  const covGap = model.learningQueue.find((q) => q.kind === "coverage-gap");
  if (covGap) {
    const dom = model.coverage.find((d) => d.id === covGap.ref);
    push("coverage-plan", covGap.ref,
      ar ? `اشرح خطتك العملية لفحص ${dom?.domain ?? covGap.ref} في lab، وإيه المخاطر اللي بتدور عليها أصلاً.`
        : `Explain your practical lab plan for ${dom?.domain ?? covGap.ref}, and the risks you would actually be hunting.`,
      [dom?.domain ?? covGap.ref, dom?.remainingWork || covGap.reason],
      "Reviewed coverage domain = that area is secure.",
      "Reviewed coverage domain = that area is secure.");
  }

  const confirmedOne = model.findings.find((f) => ["confirmed", "validated"].includes(f.finding.status));
  if (confirmedOne) {
    push("counterexample", confirmedOne.finding.id,
      ar ? `ادّي مثال مضاد: إشارة شكلها شبه ${confirmedOne.finding.id} لكنها مش ثغرة. إيه اللي يفرق بينهم في الـ scope والدليل؟`
        : `Give a counterexample: a signal that looks like ${confirmedOne.finding.id} but is NOT a vulnerability. What differs in scope and evidence?`,
      [confirmedOne.finding.id, "scope authorization required", "reproducible evidence required"],
      "Any scanner-looking signal with impact words is a vulnerability.",
      "Any scanner-looking signal with impact words is a vulnerability.");
  }

  const decision = model.decisions[model.decisions.length - 1];
  if (decision) {
    push("decision-reasoning", decision.title,
      ar ? `اشرح قرار «${decision.title}» بكلامك: إيه البديل الأقوى، وليه اخترنا ده؟`
        : `Explain the decision "${decision.title}" in your own words: strongest alternative, and why this one won.`,
      [decision.title, decision.rationale.slice(0, 240)],
      "The decision was right because the result turned out fine.",
      "The decision was right because the result turned out fine.");
  }

  const seen = new Set<string>();
  const prompts: TeachbackPrompt[] = [];
  for (const cand of candidates) {
    const key = `${cand.kind}:${cand.ref}`;
    if (seen.has(key)) continue;
    seen.add(key);
    prompts.push({ ...cand, id: `TB-${prompts.length + 1}` });
    if (prompts.length >= count) break;
  }
  return prompts;
}

/** Validate Agent-entered teach-back results against a generated session. */
export function validateTeachbackResults(raw: unknown, prompts: TeachbackPrompt[]): TeachbackResultItem[] {
  const rec = asRecord(raw, "teachback results");
  const itemsRaw = rec.items;
  if (!Array.isArray(itemsRaw)) throw new TutrexError("teachback results must contain an items array", "E_VALIDATION");
  const known = new Set(prompts.map((p) => p.id));
  const seen = new Set<string>();
  return itemsRaw.map((it, i) => {
    const ir = asRecord(it, `teachback results.items[${i}]`);
    const id = typeof ir.id === "string" ? ir.id.trim() : "";
    if (!known.has(id)) throw new TutrexError(`teachback results.items[${i}] references unknown prompt "${id}"`, "E_VALIDATION");
    if (seen.has(id)) throw new TutrexError(`teachback results.items[${i}] duplicates prompt "${id}"`, "E_VALIDATION");
    seen.add(id);
    const score = ir.score;
    if (typeof score !== "number" || !Number.isInteger(score) || score < 0 || score > 3) {
      throw new TutrexError(`teachback results.items[${i}].score must be an integer 0..3`, "E_VALIDATION");
    }
    const feedback = cleanStr(ir.feedback, 2000, `teachback results.items[${i}].feedback`);
    if (!feedback) throw new TutrexError(`teachback results.items[${i}].feedback is required`, "E_VALIDATION");
    const misconceptions = strList(ir.misconceptions, 10, 500, `teachback results.items[${i}].misconceptions`);
    const progressLevelRaw = typeof ir.progressLevel === "string" ? ir.progressLevel.trim() : undefined;
    if (progressLevelRaw !== undefined && !["explained", "practiced", "independent"].includes(progressLevelRaw)) {
      throw new TutrexError(`teachback results.items[${i}].progressLevel must be explained|practiced|independent`, "E_VALIDATION");
    }
    const demonstratedSummary = ir.demonstratedSummary === undefined
      ? undefined : cleanStr(ir.demonstratedSummary, 1000, `teachback results.items[${i}].demonstratedSummary`);
    if ((progressLevelRaw === "practiced" || progressLevelRaw === "independent") && !demonstratedSummary) {
      throw new TutrexError(
        `teachback results.items[${i}]: progressLevel "${progressLevelRaw}" requires demonstratedSummary (how the user demonstrated it, unaided)`,
        "E_VALIDATION",
      );
    }
    return {
      id,
      score: score as TeachbackScore,
      feedback,
      misconceptions,
      ...(progressLevelRaw ? { progressLevel: progressLevelRaw as TeachbackResultItem["progressLevel"] } : {}),
      ...(demonstratedSummary ? { demonstratedSummary } : {}),
    };
  });
}
