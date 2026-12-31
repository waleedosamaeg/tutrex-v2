import { TutrexError, nowIso, slugify } from "./errors.js";
import { redactSecrets } from "./redact.js";

/**
 * Output Intelligence Engine — deterministic core.
 *
 * Formatting/behaviour guidance for the Agent lives in the bundled
 * `output-intelligence` skill. This module implements only what must be
 * deterministic: preferences + presets, evidence labels, report-category
 * templates, learning modes/levels, personal knowledge + glossary records,
 * and report quality/Bidi validation heuristics. It never judges factual
 * accuracy — those criteria are reported as unavailable, not scored.
 */

export const OUTPUT_SCHEMA_VERSION = 1;

export const EVIDENCE_LABELS = [
  "VERIFIED", "OBSERVED", "INFERRED", "UNVERIFIED", "FAILED", "NOT TESTED", "NOT APPLICABLE",
] as const;
export type EvidenceLabel = (typeof EVIDENCE_LABELS)[number];

export const REPORT_CATEGORIES = ["general", "recon", "vulnerability", "development", "research", "troubleshooting"] as const;
export type ReportCategory = (typeof REPORT_CATEGORIES)[number];

export const REPORT_TEMPLATES: Record<ReportCategory, { label: string; sections: string[]; note: string }> = {
  general: {
    label: "General Technical Report",
    sections: ["Executive Summary", "Task Overview", "Execution Summary", "Important Results", "Detailed Analysis", "Evidence", "Issues and Limitations", "Recommendations", "Next Steps"],
    note: "Adaptive: omit sections that do not apply rather than padding the report.",
  },
  recon: {
    label: "Cybersecurity Reconnaissance Report",
    sections: ["Scope and Authorization", "Target Overview", "Methodology", "Tools Used", "Discovered Assets", "Services and Technologies", "Interesting Observations", "Verified Findings", "Unverified Hypotheses", "Risks and Limitations", "Recommended Next Steps"],
    note: "A hypothesis is never presented as a confirmed vulnerability. Assets are observations until scope-checked.",
  },
  vulnerability: {
    label: "Vulnerability Assessment Report",
    sections: ["Executive Summary", "Finding Identifier", "Vulnerability Name", "Severity", "CVSS Score (only when properly supported)", "Affected Asset", "Technical Description", "Evidence", "Reproduction Steps", "Impact", "Remediation", "Verification Status", "References"],
    note: "All testing respects authorization and scope; unverified findings stay UNVERIFIED.",
  },
  development: {
    label: "Development Report",
    sections: ["Objective", "Problem Identified", "Root Cause", "Technical Analysis", "Files Modified", "Changes Implemented", "Tests Performed", "Test Results", "Remaining Issues", "Next Steps"],
    note: "Test results are reported only when tests were actually run.",
  },
  research: {
    label: "Research Report",
    sections: ["Research Question", "Executive Summary", "Research Methodology", "Sources", "Findings", "Evidence", "Conflicting Information", "Limitations", "Conclusions", "Further Research"],
    note: "Source-derived facts are separated from the author's analysis; citations are never fabricated.",
  },
  troubleshooting: {
    label: "Troubleshooting Report",
    sections: ["Reported Problem", "Environment", "Symptoms", "Diagnostics", "Root Cause", "Corrective Actions", "Validation", "Prevention"],
    note: "Confirmed root causes are distinguished from hypotheses.",
  },
};

export const DECISION_FIELDS = ["Decision", "Reasoning", "Alternatives", "Trade-offs", "Constraints", "Outcome", "Lesson"] as const;

export const FAILURE_CATEGORIES = [
  "environment-error", "configuration-error", "permission-error", "dependency-error",
  "network-error", "logic-error", "tool-failure", "validation-failure", "unknown-cause",
] as const;
export type FailureCategory = (typeof FAILURE_CATEGORIES)[number];

export const AUDIENCES = ["developer", "security-engineer", "beginner", "manager", "auditor", "general"] as const;
export type Audience = (typeof AUDIENCES)[number];

// Presentation/learning levels (who the explanation is aimed at). Distinct
// from the evidence-based progress levels in learning.ts
// (explained/observed/practiced/independent), which record demonstrated skill.
export const OUTPUT_LEARNING_LEVELS = ["beginner", "intermediate", "advanced", "expert"] as const;
export type OutputLearningLevel = (typeof OUTPUT_LEARNING_LEVELS)[number];

export const LEARNING_MODES = ["explain", "teach-me", "quiz-me", "challenge-me", "compare", "deep-dive", "review"] as const;
export type OutputLearningMode = (typeof LEARNING_MODES)[number];

export const OUTPUT_LANGUAGES = ["ar-en-terms", "ar", "en", "mixed"] as const;
export type OutputLanguage = (typeof OUTPUT_LANGUAGES)[number];

export const DETAIL_LEVELS = ["concise", "adaptive", "deep-dive", "raw"] as const;
export type DetailLevel = (typeof DETAIL_LEVELS)[number];

export const OUTPUT_PRESETS = ["balanced", "concise", "deep-dive", "learn", "executive", "raw"] as const;
export type OutputPreset = (typeof OUTPUT_PRESETS)[number];

export type TriState = "when-useful" | "always" | "never";

export interface OutputPreferences {
  schemaVersion: 1;
  preset: OutputPreset;
  language: OutputLanguage;
  learningLevel: OutputLearningLevel;
  learningMode: OutputLearningMode;
  detail: DetailLevel;
  audience: Audience;
  evidence: boolean;
  rtl: boolean;
  tables: TriState;
  diagrams: TriState;
  citations: boolean;
  redact: boolean;
  // Persistent learning history (knowledge/glossary records) is opt-in.
  persistence: boolean;
  updatedAt: string;
}

export function defaultOutputPreferences(): OutputPreferences {
  return applyPreset("balanced");
}

export function applyPreset(preset: OutputPreset, base?: OutputPreferences): OutputPreferences {
  const now = nowIso();
  const common: OutputPreferences = {
    schemaVersion: 1,
    preset,
    language: base?.language ?? "ar-en-terms",
    learningLevel: base?.learningLevel ?? "intermediate",
    learningMode: "explain",
    detail: "adaptive",
    audience: "general",
    evidence: true,
    rtl: true,
    tables: "when-useful",
    diagrams: "when-useful",
    citations: true,
    redact: true,
    persistence: base?.persistence ?? false,
    updatedAt: now,
  };
  switch (preset) {
    case "balanced": return common;
    case "concise": return { ...common, detail: "concise", learningMode: "explain" };
    case "deep-dive": return { ...common, detail: "deep-dive", learningMode: "deep-dive", learningLevel: base?.learningLevel ?? "advanced", tables: "when-useful" };
    case "learn": return { ...common, detail: "adaptive", learningMode: "teach-me" };
    case "executive": return { ...common, detail: "concise", audience: "manager", learningMode: "explain" };
    case "raw": return { ...common, detail: "raw", evidence: false, tables: "never", diagrams: "never", citations: false };
  }
}

function requireOneOf<T extends string>(value: string, allowed: readonly T[], flag: string): T {
  if (!(allowed as readonly string[]).includes(value)) {
    throw new TutrexError(`${flag} must be one of ${allowed.join(", ")} (got "${value}")`, "E_VALIDATION");
  }
  return value as T;
}

function parseBoolean(value: string, flag: string): boolean {
  if (["on", "true", "yes"].includes(value)) return true;
  if (["off", "false", "no"].includes(value)) return false;
  throw new TutrexError(`${flag} must be on|off (got "${value}")`, "E_VALIDATION");
}

function parseTriState(value: string, flag: string): TriState {
  if (value === "on" || value === "always") return "always";
  if (value === "off" || value === "never") return "never";
  return requireOneOf(value, ["when-useful"] as const, flag);
}

/** Validate a raw patch (CLI flag values) into a typed partial preference update. */
export function validateOutputPatch(raw: Record<string, string | undefined>): Partial<OutputPreferences> {
  const patch: Partial<OutputPreferences> = {};
  if (raw.preset !== undefined) patch.preset = requireOneOf(raw.preset, OUTPUT_PRESETS, "--preset");
  if (raw.language !== undefined) patch.language = requireOneOf(raw.language, OUTPUT_LANGUAGES, "--language");
  if (raw.learningLevel !== undefined) patch.learningLevel = requireOneOf(raw.learningLevel, OUTPUT_LEARNING_LEVELS, "--learning-level");
  if (raw.learningMode !== undefined) patch.learningMode = requireOneOf(raw.learningMode, LEARNING_MODES, "--learning-mode");
  if (raw.detail !== undefined) patch.detail = requireOneOf(raw.detail, DETAIL_LEVELS, "--detail");
  if (raw.audience !== undefined) patch.audience = requireOneOf(raw.audience, AUDIENCES, "--audience");
  if (raw.evidence !== undefined) patch.evidence = parseBoolean(raw.evidence, "--evidence");
  if (raw.rtl !== undefined) patch.rtl = parseBoolean(raw.rtl, "--rtl");
  if (raw.citations !== undefined) patch.citations = parseBoolean(raw.citations, "--citations");
  if (raw.redact !== undefined) {
    patch.redact = parseBoolean(raw.redact, "--redact");
    if (!patch.redact) throw new TutrexError("secret redaction cannot be disabled (--redact off is refused)", "E_VALIDATION");
  }
  if (raw.persistence !== undefined) patch.persistence = parseBoolean(raw.persistence, "--persistence");
  if (raw.tables !== undefined) patch.tables = parseTriState(raw.tables, "--tables");
  if (raw.diagrams !== undefined) patch.diagrams = parseTriState(raw.diagrams, "--diagrams");
  return patch;
}

export function mergeOutputPreferences(base: OutputPreferences, patch: Partial<OutputPreferences>): OutputPreferences {
  // Applying a preset resets preset-controlled fields, then explicit patch
  // values win. `redact` can never be turned off.
  const withPreset = patch.preset ? applyPreset(patch.preset, base) : { ...base };
  const { preset: _ignored, ...rest } = patch;
  return { ...withPreset, ...rest, redact: true, updatedAt: nowIso(), schemaVersion: 1 };
}

export function normalizeOutputPreferences(raw: unknown): OutputPreferences {
  if (!raw || typeof raw !== "object") return defaultOutputPreferences();
  const r = raw as Record<string, unknown>;
  const dflt = defaultOutputPreferences();
  const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
    typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
  return {
    schemaVersion: 1,
    preset: pick(r.preset, OUTPUT_PRESETS, dflt.preset),
    language: pick(r.language, OUTPUT_LANGUAGES, dflt.language),
    learningLevel: pick(r.learningLevel, OUTPUT_LEARNING_LEVELS, dflt.learningLevel),
    learningMode: pick(r.learningMode, LEARNING_MODES, dflt.learningMode),
    detail: pick(r.detail, DETAIL_LEVELS, dflt.detail),
    audience: pick(r.audience, AUDIENCES, dflt.audience),
    evidence: typeof r.evidence === "boolean" ? r.evidence : dflt.evidence,
    rtl: typeof r.rtl === "boolean" ? r.rtl : dflt.rtl,
    tables: pick(r.tables, ["when-useful", "always", "never"] as const, dflt.tables),
    diagrams: pick(r.diagrams, ["when-useful", "always", "never"] as const, dflt.diagrams),
    citations: typeof r.citations === "boolean" ? r.citations : dflt.citations,
    redact: true,
    persistence: r.persistence === true,
    updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : dflt.updatedAt,
  };
}

// ---------------------------------------------------------------------------
// Personal knowledge records (Module 10) — lightweight, versioned, opt-in.
// Status distinguishes reading from demonstrated knowledge; practiced+
// requires evidence, demonstrated also requires a note (mirrors learning.ts).
// ---------------------------------------------------------------------------

export const KNOWLEDGE_STATUSES = ["read", "explained", "practiced", "tested", "demonstrated"] as const;
export type KnowledgeStatus = (typeof KNOWLEDGE_STATUSES)[number];
const KNOWLEDGE_RANK: Record<KnowledgeStatus, number> = { read: 0, explained: 1, practiced: 2, tested: 3, demonstrated: 4 };

export interface KnowledgeRecord {
  id: string;
  topic: string;
  category: string;
  relatedConcepts: string[];
  sourceExecutionRef?: string;
  learningLevel?: OutputLearningLevel;
  status: KnowledgeStatus;
  evidenceRef?: string;
  note?: string;
  lastReviewedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeDoc {
  schemaVersion: 1;
  records: KnowledgeRecord[];
}

export function defaultKnowledgeDoc(): KnowledgeDoc {
  return { schemaVersion: 1, records: [] };
}

export function normalizeKnowledgeDoc(raw: unknown): KnowledgeDoc {
  if (!raw || typeof raw !== "object") return defaultKnowledgeDoc();
  const records = (raw as { records?: unknown }).records;
  if (!Array.isArray(records)) return defaultKnowledgeDoc();
  return { schemaVersion: 1, records: records.filter((r): r is KnowledgeRecord => !!r && typeof r === "object") };
}

export function upsertKnowledgeRecord(doc: KnowledgeDoc, input: {
  topic: string; category?: string; relatedConcepts?: string[]; sourceExecutionRef?: string;
  learningLevel?: string; status?: string; evidenceRef?: string; note?: string; lastReviewedAt?: string;
}): KnowledgeDoc {
  const topic = redactSecrets((input.topic ?? "").trim());
  if (!topic) throw new TutrexError("knowledge topic is required (--topic)", "E_VALIDATION");
  const status = (input.status ?? "explained") as KnowledgeStatus;
  if (!KNOWLEDGE_STATUSES.includes(status)) {
    throw new TutrexError(`knowledge status must be one of ${KNOWLEDGE_STATUSES.join(", ")}`, "E_VALIDATION");
  }
  if (KNOWLEDGE_RANK[status] >= KNOWLEDGE_RANK.practiced && !input.evidenceRef) {
    throw new TutrexError(`status "${status}" requires an evidence reference (--evidence <ref>) — reading about a topic is not practicing it`, "E_VALIDATION");
  }
  if (status === "demonstrated" && !input.note) {
    throw new TutrexError(`status "demonstrated" requires a note describing how understanding was demonstrated`, "E_VALIDATION");
  }
  const learningLevel = input.learningLevel !== undefined
    ? requireOneOf(input.learningLevel, OUTPUT_LEARNING_LEVELS, "--level")
    : undefined;
  const id = slugify(topic, "topic");
  const existing = doc.records.find((r) => r.id === id);
  if (existing && KNOWLEDGE_RANK[status] < KNOWLEDGE_RANK[existing.status]) {
    throw new TutrexError(`topic "${topic}" is already recorded at higher status "${existing.status}"`, "E_VALIDATION");
  }
  const now = nowIso();
  const record: KnowledgeRecord = {
    id,
    topic,
    category: redactSecrets(input.category?.trim() || existing?.category || "general"),
    relatedConcepts: (input.relatedConcepts ?? existing?.relatedConcepts ?? []).map((c) => redactSecrets(c.trim())).filter(Boolean),
    sourceExecutionRef: input.sourceExecutionRef ? redactSecrets(input.sourceExecutionRef) : existing?.sourceExecutionRef,
    learningLevel: learningLevel ?? existing?.learningLevel,
    status,
    evidenceRef: input.evidenceRef ? redactSecrets(input.evidenceRef) : existing?.evidenceRef,
    note: input.note ? redactSecrets(input.note) : existing?.note,
    lastReviewedAt: input.lastReviewedAt ?? existing?.lastReviewedAt,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  const records = existing ? doc.records.map((r) => (r.id === id ? record : r)) : [...doc.records, record];
  return { schemaVersion: 1, records };
}

/** Topics at read/explained level are review candidates; never claim proficiency. */
export function reviewRecommendations(doc: KnowledgeDoc): Array<{ id: string; topic: string; status: KnowledgeStatus; lastReviewedAt?: string; recommendation: string }> {
  return doc.records
    .filter((r) => r.status === "read" || r.status === "explained")
    .sort((a, b) => (a.lastReviewedAt ?? a.updatedAt).localeCompare(b.lastReviewedAt ?? b.updatedAt))
    .map((r) => ({
      id: r.id, topic: r.topic, status: r.status, lastReviewedAt: r.lastReviewedAt,
      recommendation: r.status === "read"
        ? "Review and explain this topic, then record practice in a training environment — it has only been read."
        : "Practice this topic in a training environment with evidence — explained is not practiced.",
    }));
}

// ---------------------------------------------------------------------------
// Smart glossary (Module 11) — English terms preserved verbatim.
// ---------------------------------------------------------------------------

export interface GlossaryEntry {
  term: string;
  arabicEquivalent?: string;
  definition: string;
  technicalDefinition?: string;
  example?: string;
  relatedConcepts: string[];
  commonMisunderstanding?: string;
  sourceRef?: string;
  createdAt: string;
  updatedAt: string;
}

export interface GlossaryDoc {
  schemaVersion: 1;
  entries: GlossaryEntry[];
}

export function defaultGlossaryDoc(): GlossaryDoc {
  return { schemaVersion: 1, entries: [] };
}

export function normalizeGlossaryDoc(raw: unknown): GlossaryDoc {
  if (!raw || typeof raw !== "object") return defaultGlossaryDoc();
  const entries = (raw as { entries?: unknown }).entries;
  if (!Array.isArray(entries)) return defaultGlossaryDoc();
  return { schemaVersion: 1, entries: entries.filter((e): e is GlossaryEntry => !!e && typeof e === "object") };
}

export function upsertGlossaryEntry(doc: GlossaryDoc, input: {
  term: string; arabicEquivalent?: string; definition: string; technicalDefinition?: string;
  example?: string; relatedConcepts?: string[]; commonMisunderstanding?: string; sourceRef?: string;
}): GlossaryDoc {
  const term = (input.term ?? "").trim(); // preserved as-is: tool names/acronyms are never translated
  if (!term) throw new TutrexError("glossary term is required (--term)", "E_VALIDATION");
  const definition = redactSecrets((input.definition ?? "").trim());
  if (!definition) throw new TutrexError("glossary definition is required (--definition)", "E_VALIDATION");
  const existing = doc.entries.find((e) => e.term.toLowerCase() === term.toLowerCase());
  const now = nowIso();
  const entry: GlossaryEntry = {
    term: existing?.term ?? term,
    arabicEquivalent: input.arabicEquivalent ? redactSecrets(input.arabicEquivalent) : existing?.arabicEquivalent,
    definition,
    technicalDefinition: input.technicalDefinition ? redactSecrets(input.technicalDefinition) : existing?.technicalDefinition,
    example: input.example ? redactSecrets(input.example) : existing?.example,
    relatedConcepts: (input.relatedConcepts ?? existing?.relatedConcepts ?? []).map((c) => redactSecrets(c.trim())).filter(Boolean),
    commonMisunderstanding: input.commonMisunderstanding ? redactSecrets(input.commonMisunderstanding) : existing?.commonMisunderstanding,
    sourceRef: input.sourceRef ? redactSecrets(input.sourceRef) : existing?.sourceRef,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  const entries = existing ? doc.entries.map((e) => (e.term.toLowerCase() === term.toLowerCase() ? entry : e)) : [...doc.entries, entry];
  return { schemaVersion: 1, entries };
}

// ---------------------------------------------------------------------------
// Report quality & Bidi validation (Modules 06 + 09). Deterministic
// heuristics only; accuracy/depth are explicitly unavailable to automation.
// ---------------------------------------------------------------------------

/** Sum of the Module 09 criterion weights (must be 100). */
export function scoreReportQualityWeights(): number {
  return 25 + 20 + 15 + 15 + 15 + 10;
}

export interface QualityCheck {
  id: string;
  criterion: string;
  weight: number;
  kind: "automatic" | "model-assessed";
  status: "met" | "not-met" | "unavailable";
  detail: string;
}

export interface ValidationIssue { level: "critical" | "warning"; message: string }

export interface ReportValidation {
  passed: boolean;
  checks: QualityCheck[];
  criticalGates: Array<{ id: string; ok: boolean; detail: string }>;
  issues: ValidationIssue[];
  automaticScore: { earned: number; max: number; percent: number | null };
}

const ARABIC_RE = /[\u0600-\u06FF]/;
const BIDI_CONTROLS = /[\u2066-\u2069]/;

function fencedBlocks(text: string): string[] {
  const blocks: string[] = [];
  const re = /```[^\n]*\n([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) blocks.push(m[1]);
  return blocks;
}

function stripFenced(text: string): string[] {
  return text.replace(/```[^\n]*\n[\s\S]*?```/g, "").split(/\r?\n/);
}

const COMMAND_TOKENS = /\b(npm|npx|yarn|pnpm|node|tutrex|git|curl|nmap|docker|kubectl|python3?|pip3?)\b/;

export function validateReportText(text: string): ReportValidation {
  const issues: ValidationIssue[] = [];
  const gates: ReportValidation["criticalGates"] = [];
  const lower = text.toLowerCase();
  const hasArabic = ARABIC_RE.test(text);

  // Critical gate: no unredacted secret-like material.
  const secretLeak = redactSecrets(text) !== text;
  gates.push({ id: "secrets-redacted", ok: !secretLeak, detail: secretLeak ? "secret-like material detected; redact before presenting/exporting" : "no secret-like patterns detected by the redactor" });
  if (secretLeak) issues.push({ level: "critical", message: "Secret-like material present (redactor would change the text). Redact it; never persist credentials." });

  // Critical gate: no Bidi controls inside code blocks / raw evidence.
  const codeBlocks = fencedBlocks(text);
  const bidiInCode = codeBlocks.some((b) => BIDI_CONTROLS.test(b));
  gates.push({ id: "no-bidi-controls-in-code", ok: !bidiInCode, detail: bidiInCode ? "U+2066-U+2069 found inside a code block" : "no directional control characters inside code blocks" });
  if (bidiInCode) issues.push({ level: "critical", message: "Bidi isolation characters (U+2066-U+2069) inside a code block — never inject them into commands, code, paths, URLs, or raw logs." });

  // Critical gate: verified/confirmed claims need an evidence section or labels.
  const claimsVerified = /\bVERIFIED\b/.test(text) || /\bconfirmed\b/i.test(text);
  // An evidence section/refs — the word VERIFIED itself must not count.
  const hasEvidence =
    /^#{1,6}[^\n]*(evidence|أدل[ةه]|الأدلة)/im.test(text) ||
    /evidence\s*:/i.test(text) ||
    ["OBSERVED", "INFERRED", "UNVERIFIED", "FAILED", "NOT TESTED"].some((l) => text.includes(l));
  gates.push({ id: "verified-claims-have-evidence", ok: !claimsVerified || hasEvidence, detail: claimsVerified && !hasEvidence ? "VERIFIED/confirmed claim(s) present but no evidence section/labels" : "verified claims are accompanied by evidence labelling (or no such claims)" });
  if (claimsVerified && !hasEvidence) issues.push({ level: "critical", message: "A VERIFIED/confirmed claim appears without evidence labelling. Add evidence or downgrade the claim to UNVERIFIED/OBSERVED." });

  // Critical gate: failures must not be hidden behind a summary-only report.
  const mentionsFailure = /\bFAILED\b/.test(text) || /\bfailure\b|\bfailures\b/i.test(text) || /فشل|الفشل/.test(text);
  const disclosesFailure = /limitation|issue|failure|FAILED|قيود|حدود|مشكل/.test(text);
  gates.push({ id: "failures-disclosed", ok: !mentionsFailure || disclosesFailure, detail: mentionsFailure && !disclosesFailure ? "failure mentioned without a limitations/issues disclosure" : "no hidden failures detected" });

  // Critical gate (mixed text): commands must not be embedded in Arabic prose.
  const proseLines = stripFenced(text);
  const embeddedCommands: string[] = [];
  if (hasArabic) {
    for (const line of proseLines) {
      if (!ARABIC_RE.test(line)) continue;
      const withoutInlineCode = line.replace(/`[^`]*`/g, "");
      if (COMMAND_TOKENS.test(withoutInlineCode) && /run|install|build|check|scan|تشغيل|تثبيت|فحص/.test(withoutInlineCode + " " + line)) {
        embeddedCommands.push(line.trim().slice(0, 120));
      }
    }
  }
  gates.push({ id: "commands-isolated-in-mixed-text", ok: embeddedCommands.length === 0, detail: embeddedCommands.length ? `command(s) embedded in Arabic prose outside code formatting: ${embeddedCommands.join(" | ")}` : "no commands embedded unformatted in Arabic prose" });
  for (const c of embeddedCommands) issues.push({ level: "warning", message: `Mixed-direction line embeds a command without isolation — put the command on its own line/in a code block: ${c}` });
  // Embedded-command problems are warnings (presentation), not proof failures:
  // downgrade that gate from critical to a warning by marking it ok here.
  const cmdGate = gates.find((g) => g.id === "commands-isolated-in-mixed-text");
  if (cmdGate) cmdGate.ok = true;

  const hasHeadings = /^#{1,6}\s/m.test(text);
  const hasLimitations = /limitation|issues and|risks and|حدود|قيود/.test(lower) || /الحدود|القيود/.test(text);
  const hasNextSteps = /next steps|recommendation|الخطوات التالية|التوصيات/.test(lower) || /التالية|توصي/.test(text);
  const hasCheckpoint = /checkpoint|quiz|question|سؤال|تحقق من فهمك/.test(lower) || /سؤال/.test(text);
  const hasCitationsSection = /references|sources|مصادر|مراجع/.test(lower) || /المصادر/.test(text);

  const checks: QualityCheck[] = [
    { id: "accuracy", criterion: "Accuracy and factual grounding", weight: 25, kind: "model-assessed", status: "unavailable", detail: "Not automatically decidable; requires evidence review against recorded outputs. Never inferred from presentation quality." },
    { id: "evidence", criterion: "Evidence and traceability", weight: 20, kind: "automatic", status: hasEvidence ? "met" : "not-met", detail: hasEvidence ? "evidence section/labels present" : "no evidence section or evidence labels found" },
    { id: "clarity", criterion: "Clarity and readability", weight: 15, kind: "automatic", status: hasHeadings ? "met" : "not-met", detail: hasHeadings ? "headed structure present" : "no markdown headings found" },
    { id: "depth", criterion: "Technical depth", weight: 15, kind: "model-assessed", status: "unavailable", detail: "Model/evidence-based review only; automation does not judge depth." },
    { id: "completeness", criterion: "Completeness", weight: 15, kind: "automatic", status: hasLimitations && hasNextSteps ? "met" : "not-met", detail: `limitations section: ${hasLimitations ? "present" : "missing"}; recommendations/next steps: ${hasNextSteps ? "present" : "missing"}` },
    { id: "learning", criterion: "Learning value", weight: 10, kind: "automatic", status: hasCheckpoint ? "met" : "not-met", detail: hasCheckpoint ? "learning checkpoint/question present" : "no learning checkpoint (acceptable for non-learning reports; scored as not met)" },
  ];
  if (hasCitationsSection === false && /\baccording to\b|\bhttp/i.test(text)) {
    issues.push({ level: "warning", message: "External claims/URLs appear without a Sources/References section." });
  }
  let earned = 0;
  let max = 0;
  for (const c of checks) {
    if (c.kind !== "automatic") continue;
    max += c.weight;
    if (c.status === "met") earned += c.weight;
  }
  const passed = gates.every((g) => g.ok) && !issues.some((i) => i.level === "critical");
  return {
    passed,
    checks,
    criticalGates: gates,
    issues,
    automaticScore: { earned, max, percent: max ? Math.round((earned / max) * 100) : null },
  };
}

// ---------------------------------------------------------------------------
// Learning-mode skeletons (Module 03) — built strictly from supplied records.
// ---------------------------------------------------------------------------

export function buildLearningSkeleton(input: {
  mode: OutputLearningMode;
  level?: OutputLearningLevel;
  task?: { taskId: string; objective: string; phase?: string; status?: string; completionCriteria?: string } | null;
  events?: Array<{ type: string; createdAt?: string }>;
  progress?: Array<{ topic: string; level: string; at?: string }>;
  knowledge?: KnowledgeRecord[];
  preferences?: OutputPreferences;
}): string {
  const mode = input.mode;
  const level = input.level ?? input.preferences?.learningLevel ?? "intermediate";
  const lines: string[] = [`# Learning session — ${mode} (level: ${level})`, ""];
  const task = input.task ?? null;

  const checkpoint = (specific: string) => [
    "## Knowledge checkpoint",
    specific,
    "Answer in your own words and cite the evidence (event, artifact, or command output) that supports your answer. Reading this explanation alone does not count as practiced or demonstrated.",
  ];

  if (mode === "review") {
    lines.push("## Concepts recorded for review");
    const progress = input.progress ?? [];
    const knowledge = reviewRecommendations({ schemaVersion: 1, records: input.knowledge ?? [] });
    if (!progress.length && !knowledge.length) {
      lines.push("- No learning progress or knowledge records found. Nothing is inferred about proficiency.");
    }
    for (const p of progress) lines.push(`- ${redactSecrets(p.topic)} — ${p.level}${p.at ? ` (recorded ${p.at})` : ""}`);
    for (const k of knowledge) lines.push(`- ${redactSecrets(k.topic)} [${k.status}] — ${k.recommendation}`);
    lines.push("", "## How to use this review", "Re-explain one topic at a time, then practice it in a training environment and record evidence via `tutrex learning progress record` / `tutrex output knowledge add`.");
    return lines.join("\n");
  }

  if (!task) {
    lines.push("No task records were supplied for this session. No history is reconstructed from conversation memory.");
    lines.push("", ...checkpoint("Checkpoint: name one recorded operation you want explained and re-run this session against that task (`tutrex output learn --mode teach-me --task <id>`)."));
    return lines.join("\n");
  }

  const objective = redactSecrets(task.objective);
  const events = input.events ?? [];
  lines.push("## What happened (recorded)", `- Task \`${task.taskId}\`: ${objective}`);
  if (task.phase) lines.push(`- Phase: ${task.phase} · Status: ${task.status ?? "(unspecified)"}`);
  if (task.completionCriteria) lines.push(`- Completion criteria: ${redactSecrets(task.completionCriteria)}`);
  lines.push(`- Recorded events for this task: ${events.length}`);
  for (const e of events.slice(0, 20)) lines.push(`- ${e.createdAt ?? ""} \`${e.type}\``);

  switch (mode) {
    case "explain":
    case "teach-me":
    case "deep-dive":
      lines.push("", "## Why it was necessary (recorded rationale only)");
      lines.push(task.completionCriteria
        ? `- The recorded completion criteria were: ${redactSecrets(task.completionCriteria)}. Rationale beyond the records is labelled general background below, never presented as recorded history.`
        : "- No rationale/completion criteria were recorded for this task, so a recorded 'why' cannot be reconstructed. Record decisions with `tutrex decisions append` in future.");
      lines.push("", "## How it was implemented (recorded sequence)", events.length ? "" : "- No journal events reference this task.");
      if (mode === "deep-dive") lines.push("Deep-dive view: inspect each recorded event above, its artifacts, and the linked evidence before drawing conclusions. Commands/timestamps are included only when present in the records.");
      lines.push("", "## Alternatives and limitations (general background, not recorded history)",
        "Alternative approaches exist for most operations; their trade-offs must be assessed against the recorded constraints rather than assumed. This skeleton does not state that a specific alternative was considered unless it appears in the records above.",
        "", "## Common mistakes and professional insight (general background)",
        "Common mistake: treating an explanation (or an Agent-completed task) as demonstrated skill. Professional practice: reproduce the technique in a training environment, keep the evidence, and only then record practiced/demonstrated progress.",
        "", ...checkpoint(`Checkpoint: In your own words, what was task \`${task.taskId}\` trying to establish, and which recorded event is the strongest evidence for its outcome?`));
      break;
    case "quiz-me":
      lines.push("", "## Questions (generated from the recorded task only)", "",
        `1. What was the objective of task \`${task.taskId}\`, and how does it relate to its completion criteria?`,
        `2. Which recorded events (${events.length} found) show the task actually progressing, and which are missing?`,
        "3. What evidence would be required before this outcome could be called VERIFIED rather than OBSERVED?",
        "4. What is one alternative approach, and what recorded constraint would decide between them?",
        "", ...checkpoint("Checkpoint: answer question 3 first — if the evidence does not exist yet, the honest answer is UNVERIFIED."));
      break;
    case "challenge-me":
      lines.push("", "## Practical challenge (training/authorized environments only)", "",
        `Reproduce the technique behind task \`${task.taskId}\` ("${objective}") in an authorized training environment:`,
        "1. State the preconditions and scope/authorization you rely on.",
        "2. Perform the operation yourself and save the raw output as evidence (redacted before sharing).",
        "3. Write what the evidence does and does not prove, using VERIFIED/OBSERVED/INFERRED/UNVERIFIED labels.",
        "4. Record the result with `tutrex output knowledge add --status practiced --evidence <ref>` only after doing it.",
        "", ...checkpoint("Checkpoint: before starting, write the exact evidence you will collect and how you will know the challenge is complete."));
      break;
    case "compare": {
      lines.push("", "## Comparison (recorded approach vs alternatives)", "",
        "| Aspect | Recorded approach (from records) | Alternative |",
        "| --- | --- | --- |",
        `| Goal | ${objective} | To be assessed against the same completion criteria |`,
        `| Evidence produced | ${events.length} recorded event(s) | Must produce comparable evidence to be preferable |`,
        "| Trade-offs | See recorded events/rationale | Not recorded — assess explicitly, do not assume |",
        "", "Alternatives are not presented as historically considered unless the records say so. Use `tutrex decisions append` to record a real comparison for future sessions.",
        "", ...checkpoint("Checkpoint: which recorded constraint (scope, evidence, time, tooling) most strongly favours the recorded approach here?"));
      break;
    }
  }
  return lines.join("\n");
}
