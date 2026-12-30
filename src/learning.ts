import { TutrexError, nowIso } from "./errors.js";

export type LearningScope = "project" | "session" | "task";
export type LearningLevel = "explained" | "observed" | "practiced" | "independent";
export const LEARNING_LEVELS: LearningLevel[] = ["explained", "observed", "practiced", "independent"];

export interface LearningDoc {
  project: { enabled: boolean; updatedAt: string };
  progress: Array<{ topic: string; level: LearningLevel; evidenceRef?: string; note?: string; at: string }>;
}

export function defaultLearningDoc(): LearningDoc {
  return { project: { enabled: false, updatedAt: nowIso() }, progress: [] };
}

/** Priority: task override > session override > project setting. Default OFF. */
export function effectiveLearning(input: {
  projectEnabled: boolean;
  sessionEnabled?: boolean | null;
  taskEnabled?: boolean | null;
}): { enabled: boolean; scope: LearningScope } {
  if (input.taskEnabled !== null && input.taskEnabled !== undefined) return { enabled: input.taskEnabled, scope: "task" };
  if (input.sessionEnabled !== null && input.sessionEnabled !== undefined) return { enabled: input.sessionEnabled, scope: "session" };
  return { enabled: input.projectEnabled, scope: "project" };
}

export function recordProgress(doc: LearningDoc, topic: string, level: LearningLevel, opts: { evidenceRef?: string; note?: string } = {}): LearningDoc {
  if (!LEARNING_LEVELS.includes(level)) throw new TutrexError(`invalid learning level "${level}"`, "E_VALIDATION");
  if ((level === "practiced" || level === "independent") && !opts.evidenceRef) {
    throw new TutrexError(`level "${level}" requires an evidence reference (lab artifact, exercise result) — the Agent completing a task does not count`, "E_VALIDATION");
  }
  if (level === "independent" && !opts.note) {
    throw new TutrexError(`level "independent" requires a note describing how understanding was demonstrated`, "E_VALIDATION");
  }
  const existing = doc.progress.find((p) => p.topic === topic);
  const rank = (l: LearningLevel) => LEARNING_LEVELS.indexOf(l);
  if (existing && rank(level) < rank(existing.level)) {
    throw new TutrexError(`topic "${topic}" is already recorded at higher level "${existing.level}"`, "E_VALIDATION");
  }
  const entry = { topic, level, evidenceRef: opts.evidenceRef, note: opts.note, at: nowIso() };
  const progress = existing ? doc.progress.map((p) => (p.topic === topic ? entry : p)) : [...doc.progress, entry];
  return { ...doc, progress };
}

/**
 * Build an explanation strictly from recorded journal/task data.
 * Anything not in the records is labelled as general background, never invented.
 */
export function explainFromRecords(input: {
  task: Record<string, unknown> | null;
  events: Array<Record<string, unknown>>;
  artifacts: string[];
}): string {
  const lines: string[] = [];
  const task = input.task;
  lines.push("# Explanation from recorded history");
  lines.push("");
  if (!task) {
    lines.push("No task records were found for this explanation. Nothing below is inferred from conversation history.");
    return lines.join("\n");
  }
  lines.push(`## What was recorded`);
  lines.push(`- Task \`${String(task.taskId)}\`: ${String(task.objective ?? "")}`);
  lines.push(`- Phase: ${String(task.phase ?? "(unspecified)")} · Status: ${String(task.status)}`);
  if (task.completionCriteria) lines.push(`- Completion criteria: ${String(task.completionCriteria)}`);
  lines.push("");
  lines.push("## Sequence of recorded events");
  if (input.events.length === 0) lines.push("- No journal events reference this task.");
  for (const e of input.events) {
    const payload = (e.payload as Record<string, unknown> | undefined) ?? {};
    const bits = Object.entries(payload)
      .filter(([, v]) => v !== undefined && v !== null && v !== "")
      .slice(0, 4)
      .map(([k, v]) => `${k}=${String(v)}`);
    lines.push(`- ${String(e.createdAt ?? e.ts ?? "")} \`${String(e.type)}\`${bits.length ? ` — ${bits.join(", ")}` : ""}`);
  }
  lines.push("");
  lines.push("## Artifacts");
  lines.push(input.artifacts.length ? input.artifacts.map((a) => `- ${a}`).join("\n") : "- No artifacts were recorded for this task.");
  lines.push("");
  lines.push("## General background (not recorded history)");
  lines.push("Methodology and tool-selection rationale that was not captured in the journal cannot be reconstructed here. Ask the methodology-planner skill to review the recorded events if a rationale section is missing, and record future decisions with `tutrex journal append` / `tutrex decisions append` so explanations stay evidence-based.");
  return lines.join("\n");
}
