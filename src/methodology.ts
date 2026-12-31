export interface NextActions {
  recommended: string;
  rationale: string;
  alternatives: string[];
  missingPrerequisites: string[];
  hardBlockers: string[];
  currentPosition: string;
  completed: string[];
  outstanding: string[];
  uncertainties: string[];
  generatedFrom: string;
}

interface TaskLike {
  taskId: string;
  status: string;
  objective?: string;
  phase?: string | null;
  completionCriteria?: string | null;
}

interface SessionLike {
  sessionId: string;
  status: string;
  taskId?: string | null;
}

import { analyzeFindingGraph } from "./chains.js";
import type { Finding, FindingLink } from "./intel.js";

export interface MethodologyInput {
  authorizationStatus: string;
  phase: string;
  stopped: boolean;
  tasks: TaskLike[];
  sessions: SessionLike[];
  openConflicts: Array<Record<string, unknown>>;
  hypotheses: Array<Record<string, unknown>>;
  coverage: { domains?: Array<Record<string, unknown>> };
  findings: Array<Record<string, unknown>>;
  links?: Array<Record<string, unknown>>;
  appMap?: Record<string, unknown> | null;
  /** Completed recon-ingest runs (capability run registry), when tracked. */
  reconRuns?: Array<Record<string, unknown>>;
}

const PHASE_SUGGESTIONS: Record<string, { action: string; why: string }> = {
  setup: { action: "Record authorization in .tutrex/scope.yaml, then validate it with `tutrex scope validate`", why: "no active testing is legitimate until scope and authorization are explicit" },
  recon: { action: "Run a phased passive reconnaissance plan (see /start-recon) and record observations", why: "passive asset understanding must precede any active assessment" },
  mapping: { action: "Build the Application Map from verified observations (tutrex appmap)", why: "application understanding drives hypotheses and coverage" },
  assessment: { action: "Work the highest-priority open hypothesis or coverage domain", why: "evidence-backed hypotheses outrank blind checklist execution" },
  validation: { action: "Validate suspected findings against the evidence gate (tutrex findings validate)", why: "unverified observations must not be reported as vulnerabilities" },
  reporting: { action: "Generate the technical report and executive summary (tutrex report generate)", why: "validated findings are ready to communicate" },
  retest: { action: "Retest remediated findings and record retest status", why: "closes the remediation loop" },
};

export function computeNextActions(input: MethodologyInput): NextActions {
  const completedTasks = input.tasks.filter((t) => t.status === "completed");
  const outstandingTasks = input.tasks.filter((t) => !["completed", "failed", "cancelled"].includes(t.status));
  const completed = completedTasks.map((t) => `${t.taskId}: ${t.objective ?? t.phase ?? ""}`.trim());
  const outstanding = outstandingTasks.map((t) => `${t.taskId} (${t.status}): ${t.objective ?? ""}`.trim());
  const uncertainties: string[] = [];
  const hardBlockers: string[] = [];
  const missingPrerequisites: string[] = [];

  const base = {
    completed,
    outstanding,
    uncertainties,
    missingPrerequisites,
    hardBlockers,
    currentPosition: `phase=${input.phase}, authorization=${input.authorizationStatus}, tasks: ${completedTasks.length} completed / ${outstandingTasks.length} open`,
    generatedFrom: "tutrex plan next (deterministic rules over project state)",
  };

  if (input.stopped) {
    return {
      ...base,
      recommended: "Project is STOPPED — review the stop reason, then clear it with `tutrex sessions stop --clear` if work should resume",
      rationale: "a project-wide stop control is active; no session may proceed until it is cleared",
      alternatives: ["inspect open conflicts and stale sessions before resuming"],
    };
  }

  if (input.authorizationStatus !== "granted") {
    missingPrerequisites.push("recorded authorization (authorization.status = granted with a declaration) in .tutrex/scope.yaml");
    return {
      ...base,
      recommended: "Record project authorization and authorized scope in .tutrex/scope.yaml, then run `tutrex scope validate`",
      rationale: "active testing requires explicit authorization and defined scope; discovered or publicly reachable assets are not authorization",
      alternatives: ["continue read-only project organization (tasks, application map from user-provided material) while authorization is pending"],
    };
  }

  if (input.openConflicts.length > 0) {
    hardBlockers.push(`${input.openConflicts.length} open coordination conflict(s)`);
    return {
      ...base,
      recommended: `Resolve ${input.openConflicts.length} open conflict(s) first (tutrex sessions conflicts)`,
      rationale: "conflicting sessions must be serialized or reconciled before further exclusive work",
      alternatives: ["continue independent read-only analysis that touches no locked resource"],
    };
  }

  const stale = input.sessions.filter((s) => s.status === "needs_reconciliation");
  if (stale.length > 0) {
    hardBlockers.push(`session(s) ${stale.map((s) => s.sessionId).join(", ")} need reconciliation`);
    return {
      ...base,
      recommended: "Reconcile interrupted session(s) " + stale.map((s) => s.sessionId).join(", ") + " before resuming their tasks",
      rationale: "an interrupted operation's real status is unknown; resuming blindly could duplicate or corrupt external effects",
      alternatives: ["assign the uncertain task a fresh verification task instead of resuming it"],
    };
  }

  const blocked = input.tasks.filter((t) => t.status === "blocked");
  if (blocked.length > 0) {
    return {
      ...base,
      recommended: `Unblock task ${blocked[0].taskId} (${blocked[0].objective ?? ""}) — identify its blocker in the journal first`,
      rationale: "blocked work is usually the critical path for dependent tasks",
      alternatives: outstandingTasks.filter((t) => t.status !== "blocked").map((t) => `proceed with independent task ${t.taskId}`),
    };
  }

  const uncertain = input.tasks.filter((t) => t.status === "uncertain");
  if (uncertain.length > 0) {
    uncertainties.push(`task(s) ${uncertain.map((t) => t.taskId).join(", ")} have uncertain outcomes`);
    return {
      ...base,
      recommended: `Verify the actual outcome of uncertain task(s) ${uncertain.map((t) => t.taskId).join(", ")} before repeating any of their steps`,
      rationale: "never re-execute a potentially consequential operation whose result is unknown",
      alternatives: ["mark the task failed with a note if verification shows it did not complete"],
    };
  }

  const needsEvidence = input.hypotheses
    .filter((h) => h.status === "needs-evidence" || h.status === "investigating")
    .sort((a, b) => Number(b.priorityScore ?? 0) - Number(a.priorityScore ?? 0));
  if (needsEvidence.length > 0) {
    const h = needsEvidence[0];
    uncertainties.push(`${input.hypotheses.length} hypotheses tracked, ${needsEvidence.length} awaiting evidence`);
    return {
      ...base,
      recommended: `Gather evidence for hypothesis ${String(h.id)}: ${String(h.description ?? "")}`,
      rationale: "highest-priority open hypothesis by risk/confidence/cost scoring; findings require evidence, not assumptions",
      alternatives: needsEvidence.slice(1, 3).map((x) => `then hypothesis ${String(x.id)}`),
    };
  }

  // Finding-graph intelligence: a suspected keystone outranks the generic
  // "validate N findings" advice, and unreviewed link suggestions are cheap
  // high-value decisions. Both never override scope/conflict blockers above.
  const graphLinks = (input.links ?? []) as unknown as FindingLink[];
  if (graphLinks.length > 0) {
    const analysis = analyzeFindingGraph(input.findings as unknown as Finding[], graphLinks, { appMap: input.appMap ?? null });
    const suspectedKeystone = analysis.keystones.find((k) =>
      k.suspected && analysis.chains.some((c) => c.path.includes(k.findingId)));
    if (suspectedKeystone) {
      const chain = analysis.chains.find((c) => c.path.includes(suspectedKeystone.findingId));
      const f = (input.findings as unknown as Finding[]).find((x) => x.id === suspectedKeystone.findingId);
      uncertainties.push(`${analysis.candidateChains} candidate chain(s) derived; ${suspectedKeystone.findingId} is a suspected keystone`);
      return {
        ...base,
        recommended: `Validate suspected keystone finding ${suspectedKeystone.findingId}${f ? ` ("${f.title}")` : ""} first — it sits in a candidate attack chain (${chain ? chain.path.join(" -> ") : ""})`,
        rationale: `this finding unlocks or kills the whole chain (combined-severity candidate ${chain?.combinedSeverityCandidate ?? "?"}, chain confidence ${chain?.confidence ?? "?"}); validating it has higher value than validating an isolated suspected finding. The chain stays a candidate until every node passes the evidence gate and every hop link is confirmed`,
        alternatives: [
          ...(analysis.pendingSuggestions ? [`review ${analysis.pendingSuggestions} suggested link(s) first (tutrex findings links --status suggested)`] : []),
          "validate a different suspected finding with the evidence gate",
        ],
      };
    }
    if (analysis.pendingSuggestions > 0) {
      uncertainties.push(`${analysis.pendingSuggestions} suggested finding link(s) await a confirm/reject decision`);
      return {
        ...base,
        recommended: `Review ${analysis.pendingSuggestions} suggested finding link(s) (tutrex findings links --status suggested)`,
        rationale: "link suggestions are deterministic proposals awaiting agent/human judgment; deciding them is cheap and determines whether derived chains are real attack paths or noise",
        alternatives: ["validate suspected findings with the evidence gate (tutrex findings validate <id>)"],
      };
    }
  }

  const unvalidated = input.findings.filter((f) => ["observed", "suspected"].includes(String(f.status ?? "")));
  if (unvalidated.length > 0) {
    return {
      ...base,
      recommended: `Validate ${unvalidated.length} suspected finding(s) with the evidence gate (tutrex findings validate <id>)`,
      rationale: "suspected issues must pass reproducibility/evidence/scope checks before being treated as vulnerabilities",
      alternatives: ["mark duplicates or false positives with reasons"],
    };
  }

  // Capability planner: in recon phase with authorization granted but no
  // recorded recon runs yet, the explainable capability plan outranks
  // generic coverage advice — it picks sources from current health,
  // fallbacks, egress and budget headroom instead of blind re-runs.
  if (input.phase === "recon" && Array.isArray(input.reconRuns) && input.reconRuns.filter((r) => String(r.status ?? "completed") === "completed").length === 0) {
    return {
      ...base,
      recommended: "Plan passive recon from recorded state: `tutrex capabilities plan --profile recon-passive` — then run the ready items (each still scope/budget-checked at execution) and `tutrex recon ingest` their output",
      rationale: "phase=recon with no completed recon runs recorded; the planner deterministically explains which sources answer the open questions given current capability health/locations, fallbacks, egress levels, opt-ins, and budget headroom — so sessions don't duplicate queries or burn metered calls",
      alternatives: [
        "run `/start-recon` for the full phased recon workflow",
        "continue an outstanding task below if one is already the critical path",
      ],
    };
  }

  const notReviewed = (input.coverage.domains ?? []).filter((d) => String(d.status) === "not-reviewed");
  const suggestion = PHASE_SUGGESTIONS[input.phase] ?? PHASE_SUGGESTIONS.setup;
  if (outstandingTasks.length === 0 && notReviewed.length > 0) {
    return {
      ...base,
      recommended: `Plan coverage for domain "${String(notReviewed[0].domain ?? notReviewed[0].id)}" (${suggestion.action})`,
      rationale: `${suggestion.why}; ${notReviewed.length} coverage domain(s) remain not reviewed — prioritize by risk, never blindly sweep a checklist`,
      alternatives: ["start with a different unreviewed domain if application context suggests higher risk"],
    };
  }

  if (outstandingTasks.length > 0) {
    const inProgress = outstandingTasks.find((t) => t.status === "in_progress");
    const t = inProgress ?? outstandingTasks[0];
    return {
      ...base,
      recommended: `${inProgress ? "Continue" : "Start"} task ${t.taskId}: ${t.objective ?? ""}`,
      rationale: t.completionCriteria ? `completion criteria: ${t.completionCriteria}` : "oldest outstanding task on the current methodology path",
      alternatives: outstandingTasks.slice(1, 3).map((x) => `or task ${x.taskId}`),
    };
  }

  return {
    ...base,
    recommended: suggestion.action,
    rationale: suggestion.why,
    alternatives: ["set the methodology phase first (`tutrex plan set-phase <phase>`) if the project has moved on"],
    uncertainties: [...uncertainties, "no tasks are currently recorded — the methodology plan may be stale"],
  };
}
