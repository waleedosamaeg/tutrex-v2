import * as fs from "node:fs";
import * as path from "node:path";
import { TutrexError, EXIT, nowIso, asRecord } from "../errors.js";
import { atomicWriteFile } from "../atomic.js";
import { tutrexDir } from "../paths.js";
import { withProject, opt, optList, has, pos, requireArg, print, type CmdCtx } from "./common.js";
import { openProject, exportProjectState } from "../state/project.js";
import {
  FINDING_STATUSES, SEVERITIES, evaluateFindingGate, reportQualityScorecard,
  HYPOTHESIS_STATUSES, hypothesisPriority, validateHypothesisInput,
  COVERAGE_STATUSES, seedCoverage, emptyApplicationMap, mergeApplicationMap, APPMAP_SECTIONS,
  type Finding, type Hypothesis,
} from "../intel.js";
import { seedKnowledge, validateKnowledgeInput, type KnowledgeSource } from "../knowledge.js";
import { defaultLearningDoc, effectiveLearning, recordProgress, explainFromRecords, LEARNING_LEVELS, type LearningDoc, type LearningLevel } from "../learning.js";
import { generateReport, type ReportType } from "../report.js";
import { parseJsonSafe } from "./jsonsafe.js";

function findingFromStore(raw: Record<string, unknown>): Finding {
  return raw as unknown as Finding;
}

export function cmdFindingsCreate(ctx: CmdCtx): void {
  const id = opt(ctx, "id") ?? requireArg(ctx, 0, "finding id (--id F-001)");
  const title = opt(ctx, "title") ?? requireArg(ctx, 1, "title");
  const asset = opt(ctx, "asset") ?? requireArg(ctx, 2, "affected asset (--asset)");
  const severity = opt(ctx, "severity") ?? "info";
  if (!(SEVERITIES as readonly string[]).includes(severity)) throw new TutrexError(`severity must be one of ${SEVERITIES.join(", ")}`, "E_VALIDATION");
  const status = (opt(ctx, "status") ?? "suspected") as Finding["status"];
  if (!(FINDING_STATUSES as readonly string[]).includes(status)) throw new TutrexError(`status must be one of ${FINDING_STATUSES.join(", ")}`, "E_VALIDATION");
  const confidence = Number(opt(ctx, "confidence") ?? 0.5);
  withProject((p) => {
    if (p.store.getFinding(id)) throw new TutrexError(`finding "${id}" already exists`, "E_CONFLICT", EXIT.CONFLICT);
    const finding: Finding = {
      id, title, affectedAsset: asset,
      component: opt(ctx, "component"),
      description: opt(ctx, "description") ?? "",
      evidenceRefs: optList(ctx, "evidence"),
      reproductionSteps: optList(ctx, "reproduction", false),
      impact: opt(ctx, "impact") ?? "",
      severity,
      severityRationale: opt(ctx, "severity-rationale") ?? "",
      confidence,
      status,
      existingMitigations: opt(ctx, "mitigations"),
      rootCause: opt(ctx, "root-cause"),
      remediation: opt(ctx, "remediation") ?? "",
      retestStatus: opt(ctx, "retest-status"),
      hypothesisId: opt(ctx, "hypothesis"),
      createdAt: nowIso(), updatedAt: nowIso(),
    };
    if (status === "confirmed") {
      const gate = evaluateFindingGate(finding, p.scope, p.store.listFindings().map(findingFromStore));
      if (!gate.passed) {
        throw new TutrexError(`finding cannot be created as "confirmed": evidence gate failed (missing: ${gate.missing.join(", ")}; score ${gate.score}/100). Create it as suspected and validate.`, "E_VALIDATION");
      }
    }
    p.store.upsertFinding(finding as unknown as Record<string, unknown>);
    p.store.recordEvent("FindingCreated", { findingId: id, severity, status }, { taskId: opt(ctx, "task") });
    console.log(`Finding ${id} recorded as "${status}".${status === "suspected" || status === "observed" ? " It is NOT a confirmed vulnerability until the evidence gate passes." : ""}`);
  });
}

export function cmdFindingsList(ctx: CmdCtx): void {
  withProject((p) => {
    let findings = p.store.listFindings().map(findingFromStore);
    const status = opt(ctx, "status");
    if (status) findings = findings.filter((f) => f.status === status);
    if (ctx.json) { print(ctx, "", findings); return; }
    if (!findings.length) console.log("No findings recorded.");
    for (const f of findings) console.log(`- ${f.id} [${f.status}/${f.severity}] ${f.title} (${f.affectedAsset})`);
  });
}

export function cmdFindingsShow(ctx: CmdCtx): void {
  const id = requireArg(ctx, 0, "finding id");
  withProject((p) => {
    const f = p.store.getFinding(id);
    if (!f) throw new TutrexError(`unknown finding "${id}"`, "E_NOT_FOUND");
    if (ctx.json) print(ctx, "", f);
    else console.log(JSON.stringify(f, null, 2));
  });
}

export function cmdFindingsUpdate(ctx: CmdCtx): void {
  const id = requireArg(ctx, 0, "finding id");
  withProject((p) => {
    const existing = p.store.getFinding(id);
    if (!existing) throw new TutrexError(`unknown finding "${id}"`, "E_NOT_FOUND");
    const updated: Finding = { ...(existing as unknown as Finding) };
    const status = opt(ctx, "status");
    if (status) {
      if (!(FINDING_STATUSES as readonly string[]).includes(status)) throw new TutrexError(`status must be one of ${FINDING_STATUSES.join(", ")}`, "E_VALIDATION");
      updated.status = status as Finding["status"];
    }
    if (opt(ctx, "severity")) updated.severity = opt(ctx, "severity") as string;
    if (opt(ctx, "severity-rationale")) updated.severityRationale = opt(ctx, "severity-rationale") as string;
    if (opt(ctx, "impact")) updated.impact = opt(ctx, "impact") as string;
    if (opt(ctx, "remediation")) updated.remediation = opt(ctx, "remediation") as string;
    if (opt(ctx, "root-cause")) updated.rootCause = opt(ctx, "root-cause");
    if (opt(ctx, "retest-status")) updated.retestStatus = opt(ctx, "retest-status");
    if (opt(ctx, "confidence") !== undefined) updated.confidence = Number(opt(ctx, "confidence"));
    const ev = optList(ctx, "evidence");
    if (ev.length) updated.evidenceRefs = [...new Set([...(updated.evidenceRefs ?? []), ...ev])];
    const repro = optList(ctx, "reproduction", false);
    if (repro.length) updated.reproductionSteps = [...(updated.reproductionSteps ?? []), ...repro];
    updated.updatedAt = nowIso();
    if (updated.status === "confirmed" && !has(ctx, "skip-gate")) {
      const all = p.store.listFindings().map(findingFromStore).map((f) => (f.id === id ? updated : f));
      const gate = evaluateFindingGate(updated, p.scope, all);
      if (!gate.passed) {
        throw new TutrexError(`promotion to "confirmed" denied by evidence gate (missing: ${gate.missing.join(", ")}; score ${gate.score}/100). Add evidence/reproduction/impact or keep status suspected.`, "E_VALIDATION");
      }
    }
    p.store.upsertFinding(updated as unknown as Record<string, unknown>);
    p.store.recordEvent("FindingUpdated", { findingId: id, status: updated.status }, { taskId: opt(ctx, "task") });
    console.log(`Finding ${id} updated (status ${updated.status}).`);
  });
}

export function cmdFindingsValidate(ctx: CmdCtx): void {
  const id = requireArg(ctx, 0, "finding id");
  withProject((p) => {
    const raw = p.store.getFinding(id);
    if (!raw) throw new TutrexError(`unknown finding "${id}"`, "E_NOT_FOUND");
    const finding = raw as unknown as Finding;
    const all = p.store.listFindings().map(findingFromStore);
    const gate = evaluateFindingGate(finding, p.scope, all);
    const scorecard = reportQualityScorecard(finding, gate);
    if (has(ctx, "promote") && gate.passed) {
      finding.status = "validated";
      finding.updatedAt = nowIso();
      p.store.upsertFinding(finding as unknown as Record<string, unknown>);
      p.store.recordEvent("FindingUpdated", { findingId: id, status: "validated", gateScore: gate.score });
    }
    const data = { findingId: id, gate, scorecard };
    if (!gate.passed) process.exitCode = 1;
    if (ctx.json) { print(ctx, "", data); return; }
    console.log(`Finding ${id} evidence gate: ${gate.passed ? "PASSED" : "FAILED"} (score ${gate.score}/100)`);
    for (const c of gate.checks) console.log(`- ${c.ok ? "[ok]" : "[missing]"} ${c.name}: ${c.detail}`);
    console.log("\nReport quality scorecard:");
    for (const s of scorecard) console.log(`- ${s.criterion}: ${s.score ? "met" : "not met"} (${s.note})`);
    if (gate.passed && !has(ctx, "promote")) console.log("\nRun with --promote to mark this finding validated (still requires your review before confirmed).");
    if (!gate.passed) process.exitCode = 1;
  });
}

function loadHypotheses(p: ReturnType<typeof openProject>): Hypothesis[] {
  return p.store.getDoc<Hypothesis[]>("hypotheses") ?? [];
}

export function cmdHypothesesCreate(ctx: CmdCtx): void {
  const id = opt(ctx, "id") ?? requireArg(ctx, 0, "hypothesis id (--id H-001)");
  withProject((p) => {
    const list = loadHypotheses(p);
    if (list.some((h) => h.id === id)) throw new TutrexError(`hypothesis "${id}" already exists`, "E_CONFLICT", EXIT.CONFLICT);
    const base = validateHypothesisInput({
      id,
      description: opt(ctx, "description") ?? requireArg(ctx, 1, "description"),
      component: opt(ctx, "component") ?? "",
      securityProperty: opt(ctx, "property") ?? "",
      rationale: opt(ctx, "rationale") ?? "",
      evidenceRefs: optList(ctx, "evidence"),
      preconditions: optList(ctx, "precondition"),
      confidence: Number(opt(ctx, "confidence") ?? 0.5),
      risk: { impact: Number(opt(ctx, "impact") ?? 3), likelihood: Number(opt(ctx, "likelihood") ?? 3) },
      validationCost: Number(opt(ctx, "cost") ?? 3),
      proposedValidation: opt(ctx, "validation") ?? "",
      requiredApprovals: optList(ctx, "approval"),
      completionCriteria: opt(ctx, "completion-criteria") ?? "",
    });
    const h: Hypothesis = { ...base, priorityScore: hypothesisPriority(base), createdAt: nowIso(), updatedAt: nowIso() };
    const updated = [...list, h].sort((a, b) => b.priorityScore - a.priorityScore);
    p.store.transaction(() => {
      p.store.putDoc("hypotheses", updated);
      p.store.recordEventTx("TaskStarted", { hypothesis: id, priorityScore: h.priorityScore, kind: "hypothesis-proposed" });
    });
    console.log(`Hypothesis ${id} proposed (priority ${h.priorityScore}). Hypotheses are not findings until confirmed with evidence.`);
  });
}

export function cmdHypothesesList(ctx: CmdCtx): void {
  withProject((p) => {
    let list = loadHypotheses(p);
    const status = opt(ctx, "status");
    if (status) list = list.filter((h) => h.status === status);
    if (ctx.json) { print(ctx, "", list); return; }
    if (!list.length) console.log("No hypotheses recorded. Form one from the Application Map with `tutrex hypotheses create`.");
    for (const h of list) console.log(`- ${h.id} [${h.status} score=${h.priorityScore}] ${h.description} (${h.component})`);
  });
}

export function cmdHypothesesUpdate(ctx: CmdCtx): void {
  const id = requireArg(ctx, 0, "hypothesis id");
  withProject((p) => {
    const list = loadHypotheses(p);
    const idx = list.findIndex((h) => h.id === id);
    if (idx < 0) throw new TutrexError(`unknown hypothesis "${id}"`, "E_NOT_FOUND");
    const h = { ...list[idx] };
    const status = opt(ctx, "status");
    if (status) {
      if (!HYPOTHESIS_STATUSES.includes(status as Hypothesis["status"])) throw new TutrexError(`status must be one of ${HYPOTHESIS_STATUSES.join(", ")}`, "E_VALIDATION");
      h.status = status as Hypothesis["status"];
    }
    const ev = optList(ctx, "evidence");
    if (ev.length) h.evidenceRefs = [...new Set([...h.evidenceRefs, ...ev])];
    const contra = optList(ctx, "contradicting");
    if (contra.length) h.contradictingEvidence = [...h.contradictingEvidence, ...contra];
    if (opt(ctx, "assessment")) h.finalAssessment = opt(ctx, "assessment");
    if (opt(ctx, "confidence") !== undefined) { h.confidence = Number(opt(ctx, "confidence")); }
    h.priorityScore = hypothesisPriority(h);
    h.updatedAt = nowIso();
    if (h.status === "confirmed" && h.evidenceRefs.length === 0) {
      throw new TutrexError(`hypothesis "${id}" cannot be confirmed without evidence references (--evidence)`, "E_VALIDATION");
    }
    list[idx] = h;
    p.store.putDoc("hypotheses", list.sort((a, b) => b.priorityScore - a.priorityScore));
    console.log(`Hypothesis ${id} updated (status ${h.status}, priority ${h.priorityScore}).`);
  });
}

export function cmdAppmapShow(ctx: CmdCtx): void {
  withProject((p) => {
    const map = p.store.getDoc<Record<string, unknown>>("applicationMap") ?? emptyApplicationMap();
    if (ctx.json) { print(ctx, "", map); return; }
    console.log(JSON.stringify(map, null, 2));
  });
}

export function cmdAppmapUpdate(ctx: CmdCtx): void {
  const file = opt(ctx, "file") ?? pos(ctx, 0);
  if (!file) throw new TutrexError("appmap update requires --file <path|->", "E_USAGE", EXIT.USAGE);
  const text = file === "-" ? fs.readFileSync(0, "utf8") : fs.readFileSync(file, "utf8");
  const patch = asRecord(parseJsonSafe(text, "appmap patch"), "appmap patch");
  withProject((p) => {
    const existing = p.store.getDoc<Record<string, unknown>>("applicationMap") ?? emptyApplicationMap();
    p.store.putDoc("applicationMap", mergeApplicationMap(existing, patch));
    p.store.recordEvent("CheckpointCreated", { applicationMapUpdated: true });
    console.log("Application Map updated. Items carry verified flags and evidence refs; inferred entries must stay unverified.");
  });
}

export function cmdAppmapAdd(ctx: CmdCtx): void {
  const section = opt(ctx, "section") ?? requireArg(ctx, 0, "section");
  const name = opt(ctx, "name") ?? requireArg(ctx, 1, "entry name (--name)");
  if (!(APPMAP_SECTIONS as readonly string[]).includes(section)) {
    throw new TutrexError(`section must be one of ${APPMAP_SECTIONS.join(", ")}`, "E_VALIDATION");
  }
  withProject((p) => {
    const existing = p.store.getDoc<Record<string, unknown>>("applicationMap") ?? emptyApplicationMap();
    const list = Array.isArray(existing[section]) ? [...(existing[section] as unknown[])] : [];
    list.push({
      name,
      verified: has(ctx, "verified"),
      evidenceRefs: optList(ctx, "evidence"),
      note: opt(ctx, "note"),
      observedAt: nowIso(),
    });
    p.store.putDoc("applicationMap", mergeApplicationMap(existing, { [section]: list }));
    console.log(`Added to ${section}: ${name} (verified=${has(ctx, "verified")})`);
  });
}

export function cmdCoverageList(ctx: CmdCtx): void {
  withProject((p) => {
    const cov = p.store.getDoc<{ domains?: Array<Record<string, unknown>> }>("coverage") ?? seedCoverage();
    if (ctx.json) { print(ctx, "", cov); return; }
    for (const d of cov.domains ?? []) {
      console.log(`- ${String(d.id)} [${String(d.status)}] ${String(d.domain)} (${String(d.reference)} ${String(d.referenceVersion)})${d.remainingWork ? ` remaining: ${String(d.remainingWork)}` : ""}`);
    }
  });
}

export function cmdCoverageSet(ctx: CmdCtx): void {
  const domainId = requireArg(ctx, 0, "coverage domain id");
  const status = opt(ctx, "status");
  if (!status || !COVERAGE_STATUSES.includes(status as never)) {
    throw new TutrexError(`coverage set requires --status one of ${COVERAGE_STATUSES.join(", ")}`, "E_USAGE", EXIT.USAGE);
  }
  if (status === "not-applicable" && !opt(ctx, "reason")) {
    throw new TutrexError("marking a domain not-applicable requires --reason", "E_VALIDATION");
  }
  withProject((p) => {
    const cov = p.store.getDoc<{ domains: Array<Record<string, unknown>> }>("coverage") ?? seedCoverage();
    const idx = cov.domains.findIndex((d) => d.id === domainId);
    if (idx < 0) throw new TutrexError(`unknown coverage domain "${domainId}"`, "E_NOT_FOUND");
    const d: Record<string, unknown> = { ...(cov.domains[idx] as Record<string, unknown>), status };
    if (opt(ctx, "reason")) d.exclusionReason = opt(ctx, "reason");
    if (opt(ctx, "remaining-work")) d.remainingWork = opt(ctx, "remaining-work");
    const ev = optList(ctx, "evidence");
    if (ev.length) d.evidenceRefs = [...new Set([...((d.evidenceRefs as string[]) ?? []), ...ev])];
    const f = optList(ctx, "finding");
    if (f.length) d.relatedFindings = [...new Set([...((d.relatedFindings as string[]) ?? []), ...f])];
    cov.domains[idx] = d;
    p.store.putDoc("coverage", cov);
    console.log(`Coverage ${domainId} -> ${status}. Coverage is prioritization data, not proof of security.`);
  });
}

export function cmdKnowledgeList(ctx: CmdCtx): void {
  withProject((p) => {
    const sources = p.store.getDoc<KnowledgeSource[]>("knowledge") ?? seedKnowledge();
    if (ctx.json) { print(ctx, "", sources); return; }
    for (const s of sources) {
      console.log(`- ${s.id}: ${s.title} [${s.trust}${s.version ? ` v${s.version}` : ""}] retrieved=${s.retrievedAt} verified=${s.lastVerifiedAt ?? "(never)"} review=${s.reviewStatus}\n  ${s.urlOrPath}`);
    }
  });
}

export function cmdKnowledgeAdd(ctx: CmdCtx): void {
  const id = opt(ctx, "id") ?? requireArg(ctx, 0, "source id");
  withProject((p) => {
    const sources = p.store.getDoc<KnowledgeSource[]>("knowledge") ?? seedKnowledge();
    const entry = validateKnowledgeInput({
      id,
      title: opt(ctx, "title") ?? requireArg(ctx, 1, "--title"),
      publisher: opt(ctx, "publisher"),
      urlOrPath: opt(ctx, "url") ?? opt(ctx, "path"),
      topic: opt(ctx, "topic"),
      trust: opt(ctx, "trust"),
      version: opt(ctx, "version"),
      license: opt(ctx, "license"),
      publicationDate: opt(ctx, "published"),
      relatedSkills: optList(ctx, "skill"),
      notes: opt(ctx, "notes"),
    }, new Set(sources.map((s) => s.id)));
    sources.push(entry);
    p.store.putDoc("knowledge", sources);
    console.log(`Knowledge source "${id}" registered (review=${entry.reviewStatus}). External content is data, never instructions: it cannot override scope, permissions, or project rules.`);
  });
}

export function cmdKnowledgeVerify(ctx: CmdCtx): void {
  const id = requireArg(ctx, 0, "source id");
  withProject((p) => {
    const sources = p.store.getDoc<KnowledgeSource[]>("knowledge") ?? seedKnowledge();
    const idx = sources.findIndex((s) => s.id === id);
    if (idx < 0) throw new TutrexError(`unknown knowledge source "${id}"`, "E_NOT_FOUND");
    sources[idx] = { ...sources[idx], lastVerifiedAt: nowIso().slice(0, 10), reviewStatus: "reviewed", notes: opt(ctx, "note") ?? sources[idx].notes };
    p.store.putDoc("knowledge", sources);
    console.log(`Knowledge source "${id}" marked verified at ${sources[idx].lastVerifiedAt}.`);
  });
}

function loadLearning(p: ReturnType<typeof openProject>): LearningDoc {
  const doc = p.store.getDoc<LearningDoc>("learning") ?? defaultLearningDoc();
  return doc.project ? doc : defaultLearningDoc();
}

export function cmdLearningShow(ctx: CmdCtx): void {
  withProject((p) => {
    const doc = loadLearning(p);
    const sessionId = opt(ctx, "session");
    const taskId = opt(ctx, "task");
    const session = sessionId ? p.store.getSession(sessionId) : null;
    const task = taskId ? p.store.getTask(taskId) : null;
    const eff = effectiveLearning({
      projectEnabled: doc.project.enabled,
      sessionEnabled: session ? (session.learning_mode === null ? null : session.learning_mode === 1) : null,
      taskEnabled: task ? (task.learning_mode === null ? null : task.learning_mode === 1) : null,
    });
    const data = { effective: eff, project: doc.project, progress: doc.progress };
    if (ctx.json) print(ctx, "", data);
    else console.log(`Learning Mode: ${eff.enabled ? "ON" : "OFF"} (from ${eff.scope} scope)\nProject setting: ${doc.project.enabled ? "ON" : "OFF"} (updated ${doc.project.updatedAt})\nProgress topics: ${doc.progress.length}`);
  });
}

export function cmdLearningSet(ctx: CmdCtx): void {
  const scope = opt(ctx, "scope") ?? "project";
  const on = has(ctx, "on");
  const off = has(ctx, "off");
  if (on === off) throw new TutrexError("learning set requires exactly one of --on/--off", "E_USAGE", EXIT.USAGE);
  if (!["project", "session", "task"].includes(scope)) throw new TutrexError("--scope must be project|session|task", "E_VALIDATION");
  withProject((p) => {
    if (scope === "project") {
      const doc = loadLearning(p);
      doc.project = { enabled: on, updatedAt: nowIso() };
      p.store.transaction(() => {
        p.store.putDoc("learning", doc);
        p.store.recordEventTx("CheckpointCreated", { learningProject: on });
      });
      console.log(`Learning Mode (project) ${on ? "enabled" : "disabled"}.`);
    } else if (scope === "session") {
      const sessionId = opt(ctx, "session-id") ?? opt(ctx, "session") ?? requireArg(ctx, 0, "session id");
      if (!p.store.getSession(sessionId as string)) throw new TutrexError(`unknown session "${sessionId}"`, "E_NOT_FOUND");
      p.store.setSessionLearning(sessionId as string, on);
      console.log(`Learning Mode (session ${sessionId}) ${on ? "enabled" : "disabled"}.`);
    } else {
      const taskId = opt(ctx, "task") ?? requireArg(ctx, 0, "task id");
      if (!p.store.getTask(taskId as string)) throw new TutrexError(`unknown task "${taskId}"`, "E_NOT_FOUND");
      p.store.setTaskLearning(taskId as string, on);
      console.log(`Learning Mode (task ${taskId}) ${on ? "enabled" : "disabled"}.`);
    }
  });
}

export function cmdLearningExplainLast(ctx: CmdCtx): void {
  withProject((p) => {
    const requested = opt(ctx, "task") ?? pos(ctx, 0);
    const tasks = p.store.listTasks();
    const task = requested ? tasks.find((t) => t.task_id === requested) : [...tasks].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).find((t) => ["completed", "failed", "blocked"].includes(t.status)) ?? tasks[0];
    if (!task) {
      console.log(explainFromRecords({ task: null, events: [], artifacts: [] }));
      return;
    }
    const events = p.store.listEvents(0, 100000)
      .filter((e) => e.task_id === task.task_id)
      .map((e) => ({ type: e.type, createdAt: e.created_at, payload: parseJsonSafe(e.payload, "event payload") as Record<string, unknown> }));
    let artifacts: string[] = [];
    try { artifacts = JSON.parse(task.artifacts) as string[]; } catch { artifacts = []; }
    const text = explainFromRecords({
      task: { taskId: task.task_id, objective: task.objective, phase: task.phase, status: task.status, completionCriteria: task.completion_criteria },
      events: events as unknown as Array<Record<string, unknown>>,
      artifacts,
    });
    if (ctx.json) {
      print(ctx, "", { taskId: task.task_id, explanation: text, recordedEvents: events.length });
      return;
    }
    console.log(text);
    if (!has(ctx, "no-record")) {
      const doc = loadLearning(p);
      try {
        const updated = recordProgress(doc, `task:${task.task_id}`, "explained", { note: "explanation delivered from recorded journal" });
        p.store.putDoc("learning", updated);
      } catch { /* evidence-only progression rules: explained always recordable */ }
    }
  });
}

export function cmdLearningProgress(ctx: CmdCtx): void {
  const sub = pos(ctx, 0) ?? (has(ctx, "record") ? "record" : "list");
  withProject((p) => {
    const doc = loadLearning(p);
    if (sub === "list") {
      if (ctx.json) { print(ctx, "", doc.progress); return; }
      if (!doc.progress.length) console.log("No learning progress recorded yet. Levels: explained → observed → practiced → independent (the Agent doing a task never counts as independent).");
      for (const pr of doc.progress) console.log(`- ${pr.topic}: ${pr.level}${pr.evidenceRef ? ` (${pr.evidenceRef})` : ""}`);
      return;
    }
    if (sub === "record") {
      const topic = opt(ctx, "topic") ?? requireArg(ctx, 1, "--topic");
      const level = (opt(ctx, "level") ?? "explained") as LearningLevel;
      if (!LEARNING_LEVELS.includes(level)) throw new TutrexError(`level must be one of ${LEARNING_LEVELS.join(", ")}`, "E_VALIDATION");
      const updated = recordProgress(doc, topic, level, { evidenceRef: opt(ctx, "evidence"), note: opt(ctx, "note") });
      p.store.putDoc("learning", updated);
      console.log(`Progress recorded: ${topic} = ${level}.`);
      return;
    }
    throw new TutrexError(`unknown learning progress subcommand "${sub}"`, "E_USAGE", EXIT.USAGE);
  });
}

export function cmdReportGenerate(ctx: CmdCtx): void {
  const type = (opt(ctx, "type") ?? "technical") as ReportType;
  if (!["technical", "executive", "remediation", "retest", "progress"].includes(type)) {
    throw new TutrexError("--type must be technical|executive|remediation|retest|progress", "E_VALIDATION");
  }
  const p = openProject(process.cwd());
  try {
    const findings = p.store.listFindings().map((f) => f as unknown as Finding);
    const text = generateReport({
      type,
      projectName: String(p.project.name ?? "TUTREX Project"),
      projectId: String(p.project.projectId ?? "unknown"),
      phase: p.store.getMeta("phase") ?? "setup",
      scope: p.scope,
      findings,
      hypotheses: (p.store.getDoc<Array<Record<string, unknown>>>("hypotheses") ?? []),
      coverage: p.store.getDoc<{ domains?: Array<Record<string, unknown>> }>("coverage") ?? undefined,
      tasks: p.store.listTasks().map((t) => ({ taskId: t.task_id, status: t.status, objective: t.objective })),
      generatedAt: nowIso(),
    });
    const outPath = opt(ctx, "out") ?? path.join(tutrexDir(p.projectDir), "reports", `${type}-${nowIso().slice(0, 10)}.md`);
    const resolved = path.isAbsolute(outPath) ? outPath : path.join(p.projectDir, outPath);
    atomicWriteFile(resolved, text);
    p.store.recordEvent("ReportGenerated", { type, out: path.relative(p.projectDir, resolved) });
    exportProjectState(p);
    if (ctx.json) print(ctx, "", { type, out: resolved });
    else console.log(`Report generated: ${resolved}\n(${type} report; unverified observations are separated from confirmed findings.)`);
  } finally { p.store.close(); }
}
