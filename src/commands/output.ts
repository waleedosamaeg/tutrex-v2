import * as fs from "node:fs";
import * as path from "node:path";
import { TutrexError, EXIT } from "../errors.js";
import { withProject, opt, optList, has, pos, requireArg, print, type CmdCtx } from "./common.js";
import { openProject, type ProjectContext } from "../state/project.js";
import {
  defaultOutputPreferences, normalizeOutputPreferences, validateOutputPatch, mergeOutputPreferences,
  REPORT_CATEGORIES, REPORT_TEMPLATES, EVIDENCE_LABELS, DECISION_FIELDS, FAILURE_CATEGORIES,
  LEARNING_MODES, OUTPUT_LEARNING_LEVELS, OUTPUT_PRESETS, AUDIENCES,
  defaultKnowledgeDoc, normalizeKnowledgeDoc, upsertKnowledgeRecord, reviewRecommendations,
  defaultGlossaryDoc, normalizeGlossaryDoc, upsertGlossaryEntry,
  validateReportText, buildLearningSkeleton,
  type OutputPreferences, type OutputLearningMode,
} from "../output.js";
import { defaultLearningDoc, recordProgress, type LearningDoc } from "../learning.js";
import { parseJsonSafe } from "./jsonsafe.js";

function loadPreferences(p: ProjectContext): OutputPreferences {
  return normalizeOutputPreferences(p.store.getDoc("output"));
}

function loadKnowledge(p: ProjectContext) {
  return normalizeKnowledgeDoc(p.store.getDoc("outputKnowledge"));
}

function loadGlossary(p: ProjectContext) {
  return normalizeGlossaryDoc(p.store.getDoc("outputGlossary"));
}

function loadLearning(p: ProjectContext): LearningDoc {
  const doc = p.store.getDoc<LearningDoc>("learning") ?? defaultLearningDoc();
  return doc.project ? doc : defaultLearningDoc();
}

function requirePersistence(prefs: OutputPreferences): void {
  if (!prefs.persistence) {
    throw new TutrexError(
      "persistent learning history is opt-in and currently OFF, so nothing was stored. Enable it explicitly with `tutrex output config set --persistence on`, then retry. (Reading/listing stored records remains available while off.)",
      "E_APPROVAL_REQUIRED", EXIT.APPROVAL_REQUIRED,
    );
  }
}

export function cmdOutputConfig(ctx: CmdCtx): void {
  const setFlags = ["preset", "language", "learning-level", "learning-mode", "detail", "audience", "persistence", "evidence", "rtl", "citations", "redact", "tables", "diagrams", "reset"];
  const isSet = pos(ctx, 0) === "set" || setFlags.some((f) => has(ctx, f));
  withProject((p) => {
    const current = loadPreferences(p);
    if (!isSet && !has(ctx, "reset")) {
      if (ctx.json) { print(ctx, "", current); return; }
      console.log("Output preferences:");
      console.log(`- preset: ${current.preset} (${OUTPUT_PRESETS.join(", ")})`);
      console.log(`- language: ${current.language} · learning level: ${current.learningLevel} · learning mode: ${current.learningMode}`);
      console.log(`- detail: ${current.detail} · audience: ${current.audience}`);
      console.log(`- evidence labels: ${current.evidence ? "on" : "off"} · RTL/LTR handling: ${current.rtl ? "on" : "off"} · citations: ${current.citations ? "on" : "off"}`);
      console.log(`- tables: ${current.tables} · diagrams: ${current.diagrams} · secret redaction: always on`);
      console.log(`- persistent learning history (knowledge/glossary): ${current.persistence ? "ON (opted in)" : "OFF (opt-in; enable with: tutrex output config set --persistence on)"}`);
      console.log(`- updated: ${current.updatedAt}`);
      console.log("\nSet values: tutrex output config set --preset <balanced|concise|deep-dive|learn|executive|raw> [--language ar-en-terms|ar|en|mixed] [--learning-level beginner|intermediate|advanced|expert] [--learning-mode explain|teach-me|quiz-me|challenge-me|compare|deep-dive|review] [--detail concise|adaptive|deep-dive|raw] [--audience developer|security-engineer|beginner|manager|auditor|general] [--persistence on|off] [--evidence on|off] [--rtl on|off] [--reset]");
      return;
    }
    let updated: OutputPreferences;
    if (has(ctx, "reset")) {
      updated = { ...defaultOutputPreferences(), persistence: current.persistence };
    } else {
      const patch = validateOutputPatch({
        preset: opt(ctx, "preset"),
        language: opt(ctx, "language"),
        learningLevel: opt(ctx, "learning-level"),
        learningMode: opt(ctx, "learning-mode"),
        detail: opt(ctx, "detail"),
        audience: opt(ctx, "audience"),
        evidence: opt(ctx, "evidence"),
        rtl: opt(ctx, "rtl"),
        citations: opt(ctx, "citations"),
        redact: opt(ctx, "redact"),
        persistence: opt(ctx, "persistence"),
        tables: opt(ctx, "tables"),
        diagrams: opt(ctx, "diagrams"),
      });
      updated = mergeOutputPreferences(current, patch);
    }
    p.store.transaction(() => {
      p.store.putDoc("output", updated);
      p.store.recordEventTx("CheckpointCreated", { outputPreferencesUpdated: true, preset: updated.preset, language: updated.language });
    });
    if (ctx.json) { print(ctx, "", updated); return; }
    console.log(`Output preferences updated (preset ${updated.preset}, language ${updated.language}, persistence ${updated.persistence ? "on" : "off"}).`);
  });
}

export function cmdOutputTemplates(ctx: CmdCtx): void {
  const category = opt(ctx, "category") ?? pos(ctx, 0);
  if (category && !(REPORT_CATEGORIES as readonly string[]).includes(category)) {
    throw new TutrexError(`--category must be one of ${REPORT_CATEGORIES.join(", ")}`, "E_VALIDATION");
  }
  const templates = category
    ? { [category]: REPORT_TEMPLATES[category as keyof typeof REPORT_TEMPLATES] }
    : REPORT_TEMPLATES;
  const data = {
    categories: REPORT_CATEGORIES,
    templates,
    evidenceLabels: EVIDENCE_LABELS,
    decisionFields: DECISION_FIELDS,
    failureCategories: FAILURE_CATEGORIES,
    learningModes: LEARNING_MODES,
    learningLevels: OUTPUT_LEARNING_LEVELS,
    audiences: AUDIENCES,
    presets: OUTPUT_PRESETS,
    note: "Templates are adaptive: omit sections that do not apply. Progressive disclosure: important results first, deep detail after.",
  };
  if (ctx.json) { print(ctx, "", data); return; }
  for (const [key, t] of Object.entries(templates)) {
    console.log(`## ${key} — ${t.label}`);
    console.log(t.sections.map((s, i) => `${i + 1}. ${s}`).join("\n"));
    console.log(`Note: ${t.note}\n`);
  }
  console.log(`Evidence labels: ${EVIDENCE_LABELS.join(", ")}`);
  console.log(`Learning modes: ${LEARNING_MODES.join(", ")} · Levels: ${OUTPUT_LEARNING_LEVELS.join(", ")}`);
}

export function cmdOutputValidate(ctx: CmdCtx): void {
  const file = opt(ctx, "file") ?? pos(ctx, 0);
  let text: string;
  let source: string;
  if (file === "-") {
    text = fs.readFileSync(0, "utf8");
    source = "<stdin>";
  } else if (file) {
    const resolved = path.resolve(file);
    if (!fs.existsSync(resolved)) throw new TutrexError(`file not found: ${resolved}`, "E_NOT_FOUND");
    text = fs.readFileSync(resolved, "utf8");
    source = resolved;
  } else {
    throw new TutrexError("output validate requires --file <report.md> (or - for stdin). It checks deterministic gates only; accuracy/depth remain human/model review.", "E_USAGE", EXIT.USAGE);
  }
  const result = validateReportText(text);
  if (ctx.json) {
    print(ctx, "", { source, ...result });
  } else {
    console.log(`Output validation: ${source}`);
    console.log(`Result: ${result.passed ? "PASSED (deterministic gates)" : "FAILED (deterministic gates)"} · automatic subscore ${result.automaticScore.earned}/${result.automaticScore.max}${result.automaticScore.percent !== null ? ` (${result.automaticScore.percent}%)` : ""}`);
    console.log("Critical gates:");
    for (const g of result.criticalGates) console.log(`- ${g.ok ? "[ok]" : "[FAIL]"} ${g.id}: ${g.detail}`);
    console.log("\nQuality criteria (weights per Output Intelligence Module 09):");
    for (const c of result.checks) console.log(`- ${c.criterion} (${c.weight}%, ${c.kind}): ${c.status} — ${c.detail}`);
    for (const i of result.issues) console.log(`- ${i.level}: ${i.message}`);
    console.log("\nNote: a passing score does not prove factual correctness. Accuracy/depth are unavailable to automation and require evidence review.");
  }
  if (!result.passed) process.exitCode = 1;
}

export function cmdOutputLearn(ctx: CmdCtx): void {
  const modeRaw = opt(ctx, "mode") ?? "teach-me";
  if (!(LEARNING_MODES as readonly string[]).includes(modeRaw)) {
    throw new TutrexError(`--mode must be one of ${LEARNING_MODES.join(", ")}`, "E_VALIDATION");
  }
  const mode = modeRaw as OutputLearningMode;
  withProject((p) => {
    const prefs = loadPreferences(p);
    const requested = opt(ctx, "task") ?? (mode !== "review" ? pos(ctx, 0) : undefined);
    const tasks = p.store.listTasks();
    const taskRow = requested
      ? tasks.find((t) => t.task_id === requested)
      : mode === "review"
        ? null
        : [...tasks].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).find((t) => ["completed", "failed", "blocked"].includes(t.status)) ?? tasks[0] ?? null;
    if (requested && !taskRow) throw new TutrexError(`unknown task "${requested}"`, "E_NOT_FOUND");
    const events = taskRow
      ? p.store.listEvents(0, 100000).filter((e) => e.task_id === taskRow.task_id)
        .map((e) => ({ type: e.type, createdAt: e.created_at }))
      : [];
    const learning = loadLearning(p);
    const text = buildLearningSkeleton({
      mode,
      level: prefs.learningLevel,
      task: taskRow ? { taskId: taskRow.task_id, objective: taskRow.objective, phase: taskRow.phase ?? undefined, status: taskRow.status, completionCriteria: taskRow.completion_criteria ?? undefined } : null,
      events,
      progress: learning.progress,
      knowledge: loadKnowledge(p).records,
      preferences: prefs,
    });
    if (ctx.json) { print(ctx, "", { mode, taskId: taskRow?.task_id ?? null, recordedEvents: events.length, explanation: text }); return; }
    console.log(text);
    if (taskRow && mode !== "review" && !has(ctx, "no-record")) {
      try {
        const updated = recordProgress(loadLearning(p), `task:${taskRow.task_id}`, "explained", { note: `output learn --mode ${mode} delivered from recorded journal` });
        p.store.putDoc("learning", updated);
      } catch { /* explained is always recordable; ignore unexpected failures here */ }
    }
  });
}

export function cmdOutputKnowledge(ctx: CmdCtx): void {
  const sub = (pos(ctx, 0) ?? "list").toLowerCase();
  if (sub === "list" || sub === "") {
    withProject((p) => {
      const doc = loadKnowledge(p);
      if (ctx.json) { print(ctx, "", doc.records); return; }
      if (!doc.records.length) console.log("No personal knowledge records stored. (Persistence is opt-in: `tutrex output config set --persistence on`, then `tutrex output knowledge add`.)");
      for (const r of doc.records) {
        console.log(`- ${r.topic} [${r.status}${r.learningLevel ? `/${r.learningLevel}` : ""}] category=${r.category}${r.relatedConcepts.length ? ` related=${r.relatedConcepts.join(",")}` : ""}${r.evidenceRef ? ` evidence=${r.evidenceRef}` : ""}${r.lastReviewedAt ? ` reviewed=${r.lastReviewedAt}` : ""}`);
      }
    });
    return;
  }
  if (sub === "review") {
    withProject((p) => {
      const recs = reviewRecommendations(loadKnowledge(p));
      if (ctx.json) { print(ctx, "", recs); return; }
      if (!recs.length) console.log("No review recommendations: no topics are merely read/explained (or nothing is stored). Proficiency is never inferred.");
      for (const r of recs) console.log(`- ${r.topic} [${r.status}]: ${r.recommendation}`);
    });
    return;
  }
  if (sub === "add") {
    withProject((p) => {
      const prefs = loadPreferences(p);
      requirePersistence(prefs);
      const topic = opt(ctx, "topic") ?? requireArg(ctx, 1, "--topic <topic>");
      const status = opt(ctx, "status");
      const updated = upsertKnowledgeRecord(loadKnowledge(p), {
        topic,
        category: opt(ctx, "category"),
        relatedConcepts: optList(ctx, "related"),
        sourceExecutionRef: opt(ctx, "source"),
        learningLevel: opt(ctx, "level"),
        status,
        evidenceRef: opt(ctx, "evidence"),
        note: opt(ctx, "note"),
        lastReviewedAt: opt(ctx, "reviewed-at"),
      });
      p.store.transaction(() => {
        p.store.putDoc("outputKnowledge", updated);
        p.store.recordEventTx("CheckpointCreated", { outputKnowledgeUpsert: topic, status: status ?? "explained" });
      });
      console.log(`Knowledge record stored: "${topic}" (${status ?? "explained"}). Reading/explanation alone never counts as practiced or demonstrated.`);
    });
    return;
  }
  if (sub === "delete" || sub === "remove") {
    withProject((p) => {
      requirePersistence(loadPreferences(p));
      const topic = opt(ctx, "topic") ?? requireArg(ctx, 1, "topic to delete");
      const doc = loadKnowledge(p);
      const before = doc.records.length;
      const records = doc.records.filter((r) => r.topic.toLowerCase() !== topic.toLowerCase());
      if (records.length === before) throw new TutrexError(`no knowledge record for topic "${topic}"`, "E_NOT_FOUND");
      p.store.transaction(() => {
        p.store.putDoc("outputKnowledge", { schemaVersion: 1, records });
        p.store.recordEventTx("CheckpointCreated", { outputKnowledgeDeleted: topic });
      });
      console.log(`Knowledge record deleted: "${topic}".`);
    });
    return;
  }
  throw new TutrexError(`unknown output knowledge subcommand "${sub}" (list|add|review|delete)`, "E_USAGE", EXIT.USAGE);
}

export function cmdOutputGlossary(ctx: CmdCtx): void {
  const sub = (pos(ctx, 0) ?? "list").toLowerCase();
  if (sub === "list" || sub === "") {
    withProject((p) => {
      const doc = loadGlossary(p);
      if (ctx.json) { print(ctx, "", doc.entries); return; }
      if (!doc.entries.length) console.log("Glossary is empty. Add terms with `tutrex output glossary add --term <English term> --definition <simple definition>` (persistence opt-in; original English terms are preserved).");
      for (const e of doc.entries) {
        console.log(`- ${e.term}${e.arabicEquivalent ? ` (${e.arabicEquivalent})` : ""}: ${e.definition}${e.relatedConcepts.length ? ` [related: ${e.relatedConcepts.join(", ")}]` : ""}`);
      }
    });
    return;
  }
  if (sub === "show") {
    withProject((p) => {
      const term = opt(ctx, "term") ?? requireArg(ctx, 1, "term");
      const entry = loadGlossary(p).entries.find((e) => e.term.toLowerCase() === term.toLowerCase());
      if (!entry) throw new TutrexError(`no glossary entry for "${term}"`, "E_NOT_FOUND");
      if (ctx.json) { print(ctx, "", entry); return; }
      console.log(`${entry.term}${entry.arabicEquivalent ? ` (${entry.arabicEquivalent})` : ""}`);
      console.log(`- Definition: ${entry.definition}`);
      if (entry.technicalDefinition) console.log(`- Technical definition: ${entry.technicalDefinition}`);
      if (entry.example) console.log(`- Example: ${entry.example}`);
      if (entry.relatedConcepts.length) console.log(`- Related: ${entry.relatedConcepts.join(", ")}`);
      if (entry.commonMisunderstanding) console.log(`- Common misunderstanding: ${entry.commonMisunderstanding}`);
      if (entry.sourceRef) console.log(`- Source: ${entry.sourceRef}`);
    });
    return;
  }
  if (sub === "add") {
    withProject((p) => {
      requirePersistence(loadPreferences(p));
      const term = opt(ctx, "term") ?? requireArg(ctx, 1, "--term <term>");
      const updated = upsertGlossaryEntry(loadGlossary(p), {
        term,
        arabicEquivalent: opt(ctx, "arabic"),
        definition: opt(ctx, "definition") ?? requireArg(ctx, 2, "--definition <simple definition>"),
        technicalDefinition: opt(ctx, "technical"),
        example: opt(ctx, "example"),
        relatedConcepts: optList(ctx, "related"),
        commonMisunderstanding: opt(ctx, "misunderstanding"),
        sourceRef: opt(ctx, "source"),
      });
      p.store.transaction(() => {
        p.store.putDoc("outputGlossary", updated);
        p.store.recordEventTx("CheckpointCreated", { outputGlossaryUpsert: term });
      });
      console.log(`Glossary entry stored for "${term}" (original term preserved).`);
    });
    return;
  }
  if (sub === "delete" || sub === "remove") {
    withProject((p) => {
      requirePersistence(loadPreferences(p));
      const term = opt(ctx, "term") ?? requireArg(ctx, 1, "term to delete");
      const doc = loadGlossary(p);
      const entries = doc.entries.filter((e) => e.term.toLowerCase() !== term.toLowerCase());
      if (entries.length === doc.entries.length) throw new TutrexError(`no glossary entry for "${term}"`, "E_NOT_FOUND");
      p.store.transaction(() => {
        p.store.putDoc("outputGlossary", { schemaVersion: 1, entries });
        p.store.recordEventTx("CheckpointCreated", { outputGlossaryDeleted: term });
      });
      console.log(`Glossary entry deleted: "${term}".`);
    });
    return;
  }
  throw new TutrexError(`unknown output glossary subcommand "${sub}" (list|add|show|delete)`, "E_USAGE", EXIT.USAGE);
}

export function cmdOutput(ctx: CmdCtx): void {
  // JSON parse helper kept for parity with other command modules (events are
  // already parsed by the store layer in learn mode).
  void parseJsonSafe;
  void openProject;
  const sub = (pos(ctx, 0) ?? "config").toLowerCase();
  // Re-dispatch with the subcommand consumed: build a tail context.
  const tail: CmdCtx = { ...ctx, args: ctx.args.slice(1) };
  switch (sub) {
    case "config": cmdOutputConfig(tail); break;
    case "templates": cmdOutputTemplates(tail); break;
    case "validate": cmdOutputValidate(tail); break;
    case "learn": cmdOutputLearn(tail); break;
    case "knowledge": cmdOutputKnowledge(tail); break;
    case "glossary": cmdOutputGlossary(tail); break;
    default:
      throw new TutrexError(`unknown output subcommand "${sub}" (config|templates|validate|learn|knowledge|glossary)`, "E_USAGE", EXIT.USAGE);
  }
}
