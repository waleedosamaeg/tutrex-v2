import type { NextActions } from "../methodology.js";
import { openCodeDocsNote } from "./statusText.js";
import { analyzeFindingGraph } from "../chains.js";
import type { Finding, FindingLink } from "../intel.js";

function str(v: unknown, fallback = "—"): string {
  return v === undefined || v === null || v === "" ? fallback : String(v);
}

export function renderStatusMarkdown(snapshot: Record<string, unknown>): string {
  const project = (snapshot.project as Record<string, unknown> | undefined) ?? {};
  const tasks = Array.isArray(snapshot.tasks) ? (snapshot.tasks as Array<Record<string, unknown>>) : [];
  const sessions = Array.isArray(snapshot.sessions) ? (snapshot.sessions as Array<Record<string, unknown>>) : [];
  const findings = Array.isArray(snapshot.findings) ? (snapshot.findings as Array<Record<string, unknown>>) : [];
  const conflicts = Array.isArray(snapshot.openConflicts) ? snapshot.openConflicts : [];
  const locks = Array.isArray(snapshot.locks) ? (snapshot.locks as Array<Record<string, unknown>>) : [];
  const next = snapshot.nextActions as NextActions | null;

  const byStatus = (status: string) => tasks.filter((t) => t.status === status);
  const lines: string[] = [];
  lines.push(`# ${str(project.name, "TUTREX Project")} — Current Status`);
  lines.push("");
  lines.push(`> Generated from .tutrex/state/project-state.json. Derived view — edit state via the tutrex CLI, not this file.`);
  lines.push(`> Last event seq: ${str(snapshot.lastEventSeq, "0")} · Exported: ${str(snapshot.exportedAt)} · Snapshot checksum: \`${str(snapshot.checksum)}\``);
  lines.push("");
  lines.push(`- **Project ID:** ${str(snapshot.projectId)}`);
  lines.push(`- **Phase:** ${str(snapshot.phase)}`);
  lines.push(`- **Authorization:** ${str(snapshot.authorizationStatus)}`);
  lines.push(`- **Stopped:** ${snapshot.stopped ? "YES" : "no"}${snapshot.stopReason ? ` (${str(snapshot.stopReason)})` : ""}`);
  lines.push(`- **Learning Mode (project):** ${snapshot.learningMode ? "ON" : "OFF"}`);
  lines.push(`- **Last checkpoint:** ${str(snapshot.lastCheckpointAt)}`);
  lines.push("");
  lines.push("## Tasks");
  lines.push(`- Completed: ${byStatus("completed").length} · In progress: ${byStatus("in_progress").length} · Blocked: ${byStatus("blocked").length} · Uncertain: ${byStatus("uncertain").length} · Open total: ${tasks.filter((t) => !["completed", "failed", "cancelled"].includes(String(t.status))).length}`);
  for (const t of tasks.filter((x) => !["completed"].includes(String(x.status))).slice(0, 20)) {
    lines.push(`- \`${str(t.taskId)}\` [${str(t.status)}] ${str(t.objective)}`);
  }
  lines.push("");
  lines.push("## Sessions");
  if (sessions.length === 0) lines.push("- none registered yet");
  for (const s of sessions.slice(0, 20)) {
    lines.push(`- \`${str(s.sessionId)}\` [${str(s.status)}] task=${str(s.taskId)} agent=${str(s.agent)} heartbeat=${str(s.lastHeartbeat)}`);
  }
  lines.push("");
  lines.push("## Findings");
  lines.push(`- Total: ${findings.length} · Confirmed/validated: ${findings.filter((f) => ["confirmed", "validated"].includes(String(f.status))).length} · Suspected/unverified: ${findings.filter((f) => ["observed", "suspected"].includes(String(f.status))).length}`);
  const graphLinks = ((snapshot.findingLinks as unknown[]) ?? []) as unknown as FindingLink[];
  if (findings.length || graphLinks.length) {
    const appMap = ((snapshot.documents as Record<string, unknown> | undefined)?.applicationMap as Record<string, unknown> | undefined) ?? null;
    const graph = analyzeFindingGraph(findings as unknown as Finding[], graphLinks, { appMap });
    lines.push(`- Graph: ${graphLinks.length} link(s) · ${graph.pendingSuggestions} suggested pending · ${graph.confirmedChains} confirmed / ${graph.candidateChains} candidate chain(s)${graph.sensitiveChains ? ` · ★ ${graph.sensitiveChains} sensitive` : ""}${graph.keystones[0] ? ` · keystone: ${graph.keystones[0].findingId}` : ""}`);
  }
  lines.push("");
  lines.push("## Coordination");
  lines.push(`- Open conflicts: ${conflicts.length} · Active locks: ${locks.length}`);
  for (const l of locks.slice(0, 20)) {
    lines.push(`- lock \`${str(l.resource_key)}\` (${str(l.mode)}/${str(l.lock_kind)}) held by ${str(l.session_id)} until ${str(l.expires_at)}`);
  }
  lines.push("");
  if (next) {
    lines.push("## Recommended next action");
    lines.push(`**${next.recommended}**`);
    lines.push("");
    lines.push(`Why: ${next.rationale}`);
    lines.push("");
  }
  lines.push(openCodeDocsNote());
  lines.push("");
  return lines.join("\n");
}

export function renderNextMarkdown(next: NextActions): string {
  const lines = [
    "# Next Actions",
    "",
    `> ${next.generatedFrom}`,
    "",
    `## Current position`,
    next.currentPosition,
    "",
    `## Recommended next action`,
    `**${next.recommended}**`,
    "",
    `Why: ${next.rationale}`,
    "",
  ];
  if (next.hardBlockers.length) {
    lines.push("## Hard blockers", ...next.hardBlockers.map((b) => `- ${b}`), "");
  }
  if (next.missingPrerequisites.length) {
    lines.push("## Missing prerequisites", ...next.missingPrerequisites.map((m) => `- ${m}`), "");
  }
  if (next.alternatives.length) {
    lines.push("## Alternatives", ...next.alternatives.map((a) => `- ${a}`), "");
  }
  lines.push("## Completed", ...(next.completed.length ? next.completed.map((c) => `- ${c}`) : ["- (nothing recorded yet)"]), "");
  lines.push("## Outstanding", ...(next.outstanding.length ? next.outstanding.map((o) => `- ${o}`) : ["- (nothing outstanding)"]), "");
  if (next.uncertainties.length) {
    lines.push("## Uncertainties", ...next.uncertainties.map((u) => `- ${u}`), "");
  }
  return lines.join("\n") + "\n";
}
