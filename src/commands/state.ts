import * as fs from "node:fs";
import * as path from "node:path";
import { TutrexError, EXIT, newId, nowIso } from "../errors.js";
import { atomicWriteFile, backupFile, sha256 } from "../atomic.js";
import { tutrexDir } from "../paths.js";
import { withProject, opt, optList, has, pos, requireArg, print, type CmdCtx } from "./common.js";
import {
  openProject, exportProjectState, checkpointProject, loadScopeFile, ensureScopeFresh,
} from "../state/project.js";
import { serializeScope, parseScope, validateScope, checkScope, classifyTarget, type ScopeConfig } from "../scope.js";
import { stringifyYaml } from "../yamlio.js";
import { currentNextActions } from "../state/project.js";
import { SESSION_STATUSES, serializeSession, serializeTask } from "../state/store.js";
import { computeNextActions } from "../methodology.js";
import { redactSecrets } from "../redact.js";
import { analyzeFindingGraph } from "../chains.js";
import type { Finding, FindingLink } from "../intel.js";

function csvOrList(ctx: CmdCtx, name: string): string[] {
  return optList(ctx, name, true);
}

export function cmdStatus(ctx: CmdCtx): void {
  withProject((p) => {
    const snapshot = exportProjectState(p);
    if (ctx.json) { print(ctx, "", snapshot); return; }
    const statusPath = path.join(tutrexDir(p.projectDir), "state", "CURRENT_STATUS.md");
    console.log(fs.readFileSync(statusPath, "utf8"));
  });
}

export function cmdCheckpoint(ctx: CmdCtx): void {
  const note = opt(ctx, "note") ?? opt(ctx, "message") ?? "manual checkpoint";
  const p = openProject(process.cwd());
  try {
    const { snapshot, backupPath } = checkpointProject(p, note);
    if (ctx.json) print(ctx, "", { checkpoint: backupPath, lastEventSeq: snapshot.lastEventSeq, exportedAt: snapshot.exportedAt });
    else console.log(`Checkpoint created.\n- Database backup: ${backupPath}\n- Last event seq: ${String(snapshot.lastEventSeq)}\nState exported to .tutrex/state/project-state.json (checksum ${String(snapshot.checksum).slice(0, 12)}…)\nRecovery: run \`tutrex resume\` in a new session.`);
  } finally {
    p.store.close();
  }
}

export function cmdResume(ctx: CmdCtx): void {
  withProject((p) => {
    const snapshot = exportProjectState(p);
    const events = p.store.listEvents(Math.max(0, p.store.lastEventSeq() - 20), 20);
    const tasks = p.store.listTasks().map(serializeTask);
    const unfinished = tasks.filter((t) => !["completed", "failed", "cancelled"].includes(String(t.status)));
    const bundle = {
      instructions: [
        "Recovery protocol: this bundle was generated from durable project state, not conversation history.",
        "1. Verify scope below before any active work.",
        "2. Review unfinished tasks and uncertain outcomes; never resume a consequential operation blindly.",
        "3. Follow the recommended next action or record why a different one was chosen (tutrex decisions append).",
      ],
      project: p.project,
      phase: snapshot.phase,
      authorizationStatus: snapshot.authorizationStatus,
      scope: p.scope,
      unfinishedTasks: unfinished,
      sessions: p.store.listSessions().map(serializeSession),
      openConflicts: snapshot.openConflicts,
      locks: snapshot.locks,
      findingsSummary: (() => {
        const allFindings = snapshot.findings as unknown as Finding[];
        const allLinks = ((snapshot.findingLinks as unknown[]) ?? []) as unknown as FindingLink[];
        const appMap = ((snapshot.documents as Record<string, unknown> | undefined)?.applicationMap as Record<string, unknown> | undefined) ?? null;
        const graph = analyzeFindingGraph(allFindings, allLinks, { appMap });
        const suspectedKeystone = graph.keystones.find((k) => k.suspected && graph.chains.some((c) => c.path.includes(k.findingId)))
          ?? graph.keystones[0] ?? null;
        return {
          total: allFindings.length,
          byStatus: allFindings.reduce<Record<string, number>>((acc, f) => {
            acc[String(f.status)] = (acc[String(f.status)] ?? 0) + 1;
            return acc;
          }, {}),
          links: allLinks.length,
          pendingSuggestions: graph.pendingSuggestions,
          confirmedChains: graph.confirmedChains,
          candidateChains: graph.candidateChains,
          sensitiveChains: graph.sensitiveChains,
          topKeystone: suspectedKeystone?.findingId ?? null,
          topChains: graph.chains.slice(0, 3).map((c) => ({
            path: c.path, status: c.status, confidence: c.confidence, sensitive: c.sensitive,
            combinedSeverityCandidate: c.combinedSeverityCandidate, reachable: c.reachable,
          })),
          ruledOut: allFindings.filter((f) => ["false-positive", "rejected"].includes(String(f.status))).length,
        };
      })(),
      lastCheckpointAt: snapshot.lastCheckpointAt,
      recentEvents: events.map((e) => ({ seq: e.seq, type: e.type, taskId: e.task_id, sessionId: e.session_id, at: e.created_at })),
      nextActions: snapshot.nextActions,
    };
    if (ctx.json) { print(ctx, "", bundle); return; }
    const lines = [
      "# TUTREX context recovery bundle",
      "",
      ...bundle.instructions.map((s) => `> ${s}`),
      "",
      `Project: ${String(p.project.name ?? "")} (${String(snapshot.projectId)})`,
      `Phase: ${String(snapshot.phase)} · Authorization: ${String(snapshot.authorizationStatus)} · Stopped: ${snapshot.stopped ? "YES" : "no"}`,
      "",
      "## Authorized scope (summary)",
      ...(p.scope.authorized.length ? p.scope.authorized.map((r) => `- authorized: ${r.target}`) : ["- (none recorded — active testing is not authorized)"]),
      ...p.scope.excluded.map((r) => `- excluded: ${r.target}`),
      "",
      `## Unfinished tasks (${unfinished.length})`,
      ...(unfinished.length ? unfinished.map((t) => `- \`${String(t.taskId)}\` [${String(t.status)}] ${String(t.objective)}`) : ["- none"]),
      "",
      "## Active sessions",
      ...(bundle.sessions.length ? bundle.sessions.map((s) => `- \`${String(s.sessionId)}\` [${String(s.status)}] task=${String(s.taskId ?? "—")}`) : ["- none registered"]),
      "",
      "## Open conflicts / locks",
      `- conflicts: ${(snapshot.openConflicts as unknown[])!.length}`,
      ...((snapshot.locks as Array<Record<string, unknown>>).map((l) => `- lock ${String(l.resource_key)} (${String(l.mode)}) held by ${String(l.session_id)} until ${String(l.expires_at)}`)),
      "",
      "## Findings intelligence (graph)",
      (() => {
        const s = bundle.findingsSummary as {
          total: number; links: number; pendingSuggestions: number; confirmedChains: number;
          candidateChains: number; sensitiveChains: number; topKeystone: string | null; ruledOut: number;
          topChains: Array<{ path: string[]; status: string; confidence: number; sensitive: boolean; combinedSeverityCandidate: string; reachable: boolean }>;
        };
        if (!s.total) return "- no findings recorded yet";
        const lines = [
          `- ${s.total} finding(s) · ${s.links} link(s) · ${s.pendingSuggestions} suggested link(s) pending · ${s.confirmedChains} confirmed / ${s.candidateChains} candidate chain(s)${s.sensitiveChains ? ` · ★ ${s.sensitiveChains} sensitive` : ""} · ${s.ruledOut} ruled out`,
        ];
        if (s.topKeystone) lines.push(`- keystone to validate first: ${s.topKeystone} (see \`tutrex findings chains\`)`);
        for (const c of s.topChains) lines.push(`- chain (${c.status}${c.sensitive ? ", ★sensitive" : ""}, candidate ${c.combinedSeverityCandidate}, conf ${c.confidence}${c.reachable ? "" : ", unreachable from anonymous"}): ${c.path.join(" -> ")}`);
        return lines.join("\n");
      })(),
      "",
      `## Last checkpoint: ${String(snapshot.lastCheckpointAt ?? "(never)")}`,
      "",
      "## Recent events",
      ...events.map((e) => `- #${e.seq} ${e.type} ${e.created_at}${e.task_id ? ` task=${e.task_id}` : ""}`),
      "",
      "## Recommended next action",
      String(((snapshot.nextActions as { recommended?: string }) ?? {}).recommended ?? "(see tutrex plan next)"),
    ];
    console.log(lines.join("\n"));
  });
}

export function cmdPlanNext(ctx: CmdCtx): void {
  withProject((p) => {
    const next = currentNextActions(p);
    if (ctx.json) print(ctx, "", next);
    else console.log(renderNextText(next));
  });
}

export function renderNextText(next: ReturnType<typeof computeNextActions>): string {
  const lines = [
    `Current position: ${next.currentPosition}`,
    "",
    `Recommended next action: ${next.recommended}`,
    `Why: ${next.rationale}`,
  ];
  if (next.hardBlockers.length) lines.push("", "Hard blockers:", ...next.hardBlockers.map((b) => `- ${b}`));
  if (next.missingPrerequisites.length) lines.push("", "Missing prerequisites:", ...next.missingPrerequisites.map((m) => `- ${m}`));
  if (next.alternatives.length) lines.push("", "Alternatives:", ...next.alternatives.map((a) => `- ${a}`));
  lines.push("", `Completed (${next.completed.length}):`, ...(next.completed.length ? next.completed.map((c) => `- ${c}`) : ["- none"]));
  lines.push(`Outstanding (${next.outstanding.length}):`, ...(next.outstanding.length ? next.outstanding.map((o) => `- ${o}`) : ["- none"]));
  if (next.uncertainties.length) lines.push("", "Uncertainties:", ...next.uncertainties.map((u) => `- ${u}`));
  return lines.join("\n");
}

export function cmdPlanSetPhase(ctx: CmdCtx): void {
  const phase = requireArg(ctx, 0, "phase");
  withProject((p) => {
    const doc = (p.store.getDoc<Record<string, unknown>>("methodology") ?? {}) as Record<string, unknown>;
    const updated = { ...doc, phase, updatedAt: nowIso() };
    p.store.transaction(() => {
      p.store.putDoc("methodology", updated);
      p.store.setMeta("phase", phase);
      p.store.recordEventTx("TaskStarted", { phaseChange: phase, kind: "phase" });
      p.store.recordEventTx("CheckpointCreated", { note: `phase set to ${phase}` });
    });
    console.log(`Phase set to "${phase}". Previous state preserved in journal. Run \`tutrex plan next\` for the recommendation.`);
  });
}

export function cmdPlanShow(ctx: CmdCtx): void {
  withProject((p) => {
    const doc = p.store.getDoc("methodology") ?? { phase: p.store.getMeta("phase") };
    const next = currentNextActions(p);
    if (ctx.json) print(ctx, "", { methodology: doc, nextActions: next });
    else console.log(`${JSON.stringify(doc, null, 2)}\n\n${renderNextText(next)}`);
  });
}

export function cmdJournalAppend(ctx: CmdCtx): void {
  const type = opt(ctx, "type");
  if (!type) throw new TutrexError("journal append requires --type <EventType>", "E_USAGE", EXIT.USAGE);
  const summary = opt(ctx, "summary") ?? opt(ctx, "note") ?? "";
  withProject((p) => {
    const ev = p.store.recordEvent(type, {
      summary: redactSecrets(summary),
      objective: opt(ctx, "objective"),
      tool: opt(ctx, "tool"),
      target: opt(ctx, "target"),
      approvalRef: opt(ctx, "approval"),
      status: opt(ctx, "status"),
      artifacts: optList(ctx, "artifact"),
      error: opt(ctx, "error"),
    }, { sessionId: opt(ctx, "session"), taskId: opt(ctx, "task") });
    console.log(`Recorded event #${ev.seq} ${type} (${ev.event_id})`);
  });
}

export function cmdJournalTail(ctx: CmdCtx): void {
  const limit = Number(opt(ctx, "limit") ?? pos(ctx, 0) ?? 20);
  withProject((p) => {
    const events = p.store.listEvents(0, 100000).slice(-Math.max(1, Math.min(limit || 20, 1000)));
    if (ctx.json) {
      print(ctx, "", events.map((e) => ({ seq: e.seq, eventId: e.event_id, type: e.type, sessionId: e.session_id, taskId: e.task_id, at: e.created_at, payload: JSON.parse(e.payload) })));
      return;
    }
    for (const e of events) {
      let summary = "";
      try { summary = String((JSON.parse(e.payload) as Record<string, unknown>).summary ?? ""); } catch { /* ignore */ }
      console.log(`#${e.seq} ${e.created_at} ${e.type}${summary ? ` — ${summary}` : ""}${e.task_id ? ` [task ${e.task_id}]` : ""}`);
    }
  });
}

export function cmdDecisionsAppend(ctx: CmdCtx): void {
  const title = opt(ctx, "title") ?? pos(ctx, 0);
  const rationale = opt(ctx, "rationale") ?? "";
  if (!title) throw new TutrexError("decisions append requires --title and --rationale", "E_USAGE", EXIT.USAGE);
  withProject((p) => {
    const doc = p.store.getDoc<{ decisions: Array<Record<string, unknown>> }>("methodology") ?? { decisions: [] };
    const updated = { ...doc, decisions: [...(doc.decisions ?? []), { title, rationale, at: nowIso(), by: opt(ctx, "session") ?? null }] };
    p.store.transaction(() => {
      p.store.putDoc("methodology", updated);
      p.store.recordEventTx("CheckpointCreated", { decision: title, rationale });
    });
    console.log(`Decision recorded: ${title}`);
  });
}

export function cmdDecisionsList(ctx: CmdCtx): void {
  withProject((p) => {
    const doc = p.store.getDoc<{ decisions?: Array<Record<string, unknown>> }>("methodology");
    const decisions = doc?.decisions ?? [];
    if (ctx.json) { print(ctx, "", decisions); return; }
    if (!decisions.length) console.log("No decisions recorded yet.");
    for (const d of decisions) console.log(`- ${String(d.at)} ${String(d.title)} — ${String(d.rationale ?? "")}`);
  });
}

export function cmdScopeValidate(ctx: CmdCtx): void {
  const p = openProject(process.cwd());
  try {
    const { scope, hash } = loadScopeFile(p.projectDir);
    const problems = validateScope(scope);
    const data = { valid: problems.length === 0, problems, authorizationStatus: scope.authorization.status, authorizedCount: scope.authorized.length, excludedCount: scope.excluded.length, hash };
    if (ctx.json) print(ctx, "", data);
    else {
      if (problems.length) {
        console.log("Scope problems:");
        for (const pr of problems) console.log(`- ${pr}`);
        process.exitCode = 1;
      } else {
        console.log(`Scope is valid. Authorization: ${scope.authorization.status}. Authorized: ${scope.authorized.length}, excluded: ${scope.excluded.length}, pending: ${scope.pending.length}.`);
      }
    }
  } finally { p.store.close(); }
}

export function cmdScopeShow(ctx: CmdCtx): void {
  withProject((p) => {
    const { scope } = loadScopeFile(p.projectDir);
    if (ctx.json) print(ctx, "", scope);
    else console.log(stringifyYaml(serializeScope(scope)));
  });
}

export function cmdScopeCheck(ctx: CmdCtx): void {
  const target = requireArg(ctx, 0, "target");
  const p = openProject(process.cwd());
  try {
    ensureScopeFresh(p);
    const result = checkScope(p.scope, target);
    if (ctx.json) print(ctx, "", result);
    else console.log(`${result.authorized ? "AUTHORIZED" : "NOT AUTHORIZED"}: ${target}\nReason: ${result.reason}\nAuthorization status: ${result.authorizationStatus}`);
    if (!result.authorized) process.exitCode = EXIT.SCOPE_DENIED;
  } finally { p.store.close(); }
}

function writeScope(p: ReturnType<typeof openProject>, scope: ScopeConfig): void {
  const file = path.join(tutrexDir(p.projectDir), "scope.yaml");
  backupFile(file, path.join(tutrexDir(p.projectDir), "backups"));
  atomicWriteFile(file, stringifyYaml(serializeScope(scope)));
  // Reimport immediately so DB state matches the file.
  p.store.setMeta("scope_hash", sha256(fs.readFileSync(file, "utf8")));
  p.store.transaction(() => {
    p.store.putDoc("scope", scope);
    p.store.recordEventTx("ScopeUpdated", { authorized: scope.authorized.length, excluded: scope.excluded.length, authorizationStatus: scope.authorization.status, via: "scope command" });
  });
  p.scope = scope;
}

export function cmdScopeSetAuthorization(ctx: CmdCtx): void {
  const status = opt(ctx, "status");
  if (!status || !["granted", "pending", "revoked"].includes(status)) {
    throw new TutrexError("scope set-authorization requires --status granted|pending|revoked", "E_USAGE", EXIT.USAGE);
  }
  withProject((p) => {
    ensureScopeFresh(p);
    const scope: ScopeConfig = {
      ...p.scope,
      authorization: {
        status: status as ScopeConfig["authorization"]["status"],
        declaration: opt(ctx, "declaration") ?? p.scope.authorization.declaration,
        authorizedBy: opt(ctx, "authorized-by") ?? p.scope.authorization.authorizedBy,
        grantedAt: status === "granted" ? (opt(ctx, "granted-at") ?? nowIso()) : p.scope.authorization.grantedAt,
        reference: opt(ctx, "reference") ?? p.scope.authorization.reference,
      },
    };
    writeScope(p, scope);
    console.log(`Authorization status set to "${status}". Pending tasks on affected assets must be revalidated before execution.`);
  });
}

export function cmdScopeAddRemove(ctx: CmdCtx, mode: "add" | "remove"): void {
  const area = requireArg(ctx, 0, "area (authorized|excluded|pending)");
  const target = requireArg(ctx, 1, "target");
  if (!["authorized", "excluded", "pending"].includes(area)) throw new TutrexError(`invalid area "${area}"`, "E_USAGE", EXIT.USAGE);
  withProject((p) => {
    ensureScopeFresh(p);
    const scope: ScopeConfig = { ...p.scope, authorized: [...p.scope.authorized], excluded: [...p.scope.excluded], pending: [...p.scope.pending] };
    const list = scope[area as "authorized" | "excluded" | "pending"];
    if (mode === "add") {
      const type = opt(ctx, "type");
      let classified;
      try { classified = classifyTarget(target); } catch (e) { throw e; }
      if (type !== undefined && !["exact", "subdomains", "ip", "cidr"].includes(type)) {
        throw new TutrexError(`--type must be exact|subdomains|ip|cidr`, "E_USAGE", EXIT.USAGE);
      }
      if (type !== undefined && type !== classified.kind) {
        throw new TutrexError(`--type "${type}" does not match classified kind "${classified.kind}" for "${target}" (use "*.example.com" for subdomains, an IP literal for ip, a CIDR for cidr)`, "E_USAGE", EXIT.USAGE);
      }
      const kind = classified.kind;
      const rule = { target, normalized: classified.normalized, kind, note: opt(ctx, "note") };
      if (!list.some((r) => r.normalized === rule.normalized && r.kind === rule.kind)) list.push(rule);
      console.log(`Added ${kind} rule "${target}" to ${area}. Note: adding to "authorized" does not grant authorization unless authorization.status is already "granted".`);
    } else {
      const idx = list.findIndex((r) => r.target === target || r.normalized === target);
      if (idx >= 0) list.splice(idx, 1);
      console.log(`Removed "${target}" from ${area} (if present).`);
    }
    writeScope(p, scope);
  });
}

export function cmdStateShow(ctx: CmdCtx): void {
  withProject((p) => {
    const snapshot = exportProjectState(p);
    if (ctx.json) { print(ctx, "", snapshot); return; }
    console.log(JSON.stringify({
      projectId: snapshot.projectId,
      phase: snapshot.phase,
      authorizationStatus: snapshot.authorizationStatus,
      stopped: snapshot.stopped,
      tasks: (snapshot.tasks as unknown[]).length,
      sessions: (snapshot.sessions as unknown[]).length,
      findings: (snapshot.findings as unknown[]).length,
      openConflicts: (snapshot.openConflicts as unknown[]).length,
      lastEventSeq: snapshot.lastEventSeq,
      lastCheckpointAt: snapshot.lastCheckpointAt,
      checksum: snapshot.checksum,
    }, null, 2));
  });
}

export function cmdTasksCreate(ctx: CmdCtx): void {
  const id = opt(ctx, "id") ?? requireArg(ctx, 0, "task id");
  const objective = opt(ctx, "objective") ?? requireArg(ctx, 1, "objective");
  withProject((p) => {
    const task = p.store.createTask({
      taskId: id,
      objective,
      phase: opt(ctx, "phase") ?? undefined,
      assets: csvOrList(ctx, "asset"),
      prerequisites: csvOrList(ctx, "prerequisite"),
      dependencies: csvOrList(ctx, "depends-on"),
      approvals: csvOrList(ctx, "approval"),
      expectedOutputs: csvOrList(ctx, "expected-output"),
      resources: csvOrList(ctx, "resource"),
      conflictClass: opt(ctx, "conflict-class") ?? "none",
      completionCriteria: opt(ctx, "completion-criteria"),
      sessionId: opt(ctx, "session") ?? null,
      learningMode: has(ctx, "learning") ? true : has(ctx, "no-learning") ? false : null,
    });
    console.log(`Task ${task.task_id} created (${task.status}).`);
  });
}

export function cmdTasksList(ctx: CmdCtx): void {
  withProject((p) => {
    const tasks = p.store.listTasks(opt(ctx, "status")).map(serializeTask);
    if (ctx.json) { print(ctx, "", tasks); return; }
    if (!tasks.length) console.log("No tasks recorded. Create one with `tutrex tasks create --id T1 --objective \"...\"`.");
    for (const t of tasks) console.log(`- ${String(t.taskId)} [${String(t.status)}] ${String(t.objective)}${t.sessionId ? ` (session ${String(t.sessionId)})` : ""}`);
  });
}

export function cmdTasksShow(ctx: CmdCtx): void {
  const id = requireArg(ctx, 0, "task id");
  withProject((p) => {
    const t = p.store.getTask(id);
    if (!t) throw new TutrexError(`unknown task "${id}"`, "E_NOT_FOUND");
    if (ctx.json) print(ctx, "", serializeTask(t));
    else console.log(JSON.stringify(serializeTask(t), null, 2));
  });
}

export function cmdTasksClaim(ctx: CmdCtx): void {
  const id = requireArg(ctx, 0, "task id");
  const sessionId = opt(ctx, "session") ?? requireArg(ctx, 1, "session id (--session <id>)");
  withProject((p) => {
    const t = p.store.claimTask(id, sessionId);
    console.log(`Task ${id} claimed by session ${sessionId} (status ${t.status}).`);
  });
}

export function cmdTasksStatus(ctx: CmdCtx, status: "completed" | "failed" | "blocked" | "cancelled" | "uncertain"): void {
  const id = requireArg(ctx, 0, "task id");
  withProject((p) => {
    const t = p.store.setTaskStatus(id, status, {
      sessionId: opt(ctx, "session"),
      note: opt(ctx, "note"),
      artifacts: csvOrList(ctx, "artifact"),
    });
    console.log(`Task ${id} -> ${t.status}.`);
  });
}

export function cmdTasksHandoff(ctx: CmdCtx): void {
  const id = requireArg(ctx, 0, "task id");
  const from = opt(ctx, "from") ?? requireArg(ctx, 1, "--from <session>");
  const to = opt(ctx, "to") ?? requireArg(ctx, 2, "--to <session>");
  withProject((p) => {
    p.store.handoffTask(id, from, to);
    console.log(`Task ${id} handed off ${from} -> ${to}.`);
  });
}

export function cmdSessionsRegister(ctx: CmdCtx): void {
  const sessionId = opt(ctx, "session-id") ?? opt(ctx, "session") ?? pos(ctx, 0) ?? newId("ses");
  withProject((p) => {
    const s = p.store.registerSession({
      sessionId,
      projectId: String(p.project.projectId ?? p.store.getMeta("project_id") ?? "unknown"),
      title: opt(ctx, "title"),
      agent: opt(ctx, "agent") ?? "tutrex",
      role: opt(ctx, "role"),
      assets: csvOrList(ctx, "asset"),
      ownerInfo: opt(ctx, "owner"),
    });
    if (ctx.json) print(ctx, "", serializeSession(s));
    else console.log(`Session registered: ${sessionId} [${s.status}]\nKeep this ID for heartbeats/claims in this OpenCode session. If OpenCode exposes its session ID, pass it via --session-id so restarts resume the same identity.`);
  });
}

export function cmdSessionsHeartbeat(ctx: CmdCtx): void {
  const id = opt(ctx, "session") ?? requireArg(ctx, 0, "session id");
  withProject((p) => {
    const s = p.store.heartbeat(id, opt(ctx, "status"), opt(ctx, "task"));
    console.log(`Session ${id} heartbeat recorded (status ${s.status}).`);
  });
}

export function cmdSessionsList(ctx: CmdCtx): void {
  withProject((p) => {
    const sessions = p.store.listSessions().map(serializeSession);
    if (ctx.json) { print(ctx, "", sessions); return; }
    if (!sessions.length) console.log("No sessions registered yet. Register with `tutrex sessions register --session-id <id>`.");
    for (const s of sessions) console.log(`- ${String(s.sessionId)} [${String(s.status)}] agent=${String(s.agent ?? "—")} task=${String(s.taskId ?? "—")} heartbeat=${String(s.lastHeartbeat)}`);
  });
}

export function cmdSessionsInspect(ctx: CmdCtx): void {
  const id = requireArg(ctx, 0, "session id");
  withProject((p) => {
    const s = p.store.getSession(id);
    if (!s) throw new TutrexError(`unknown session "${id}"`, "E_NOT_FOUND");
    if (ctx.json) print(ctx, "", serializeSession(s));
    else console.log(JSON.stringify(serializeSession(s), null, 2));
  });
}

export function cmdSessionsStatus(ctx: CmdCtx): void {
  withProject((p) => {
    const sessions = p.store.listSessions();
    const tasks = p.store.listTasks();
    const locks = p.store.listLocks().length;
    const conflicts = p.store.listConflicts("open").length;
    const data = {
      sessions: sessions.length,
      activeSessions: sessions.filter((s) => ["active", "planning", "waiting", "approval_required"].includes(s.status)).length,
      needsReconciliation: sessions.filter((s) => s.status === "needs_reconciliation").length,
      tasks,
      locks,
      openConflicts: conflicts,
      stopped: p.store.isStopped(),
      budgets: p.store.getBudgets(),
    };
    if (ctx.json) print(ctx, "", { ...data, tasks: tasks.map(serializeTask) });
    else console.log(`Sessions: ${data.sessions} (${data.activeSessions} active, ${data.needsReconciliation} need reconciliation)\nTasks: ${tasks.length} (${tasks.filter((t) => t.status === "completed").length} completed)\nLocks: ${locks} · Open conflicts: ${conflicts} · Stopped: ${data.stopped ? "YES" : "no"}\nBudgets: ${data.budgets.map((b) => `${b.key} ${b.used}/${b.limit}`).join(", ") || "(none configured)"}`);
  });
}

export function cmdSessionsTasks(ctx: CmdCtx): void {
  withProject((p) => {
    const tasks = p.store.listTasks().map(serializeTask);
    if (ctx.json) { print(ctx, "", tasks); return; }
    const bySession = new Map<string, Array<Record<string, unknown>>>();
    for (const t of tasks) {
      const key = String(t.sessionId ?? "(unassigned)");
      bySession.set(key, [...(bySession.get(key) ?? []), t]);
    }
    for (const [session, list] of bySession) {
      console.log(`Session ${session}:`);
      for (const t of list) console.log(`  - ${String(t.taskId)} [${String(t.status)}] ${String(t.objective)}`);
    }
    if (!tasks.length) console.log("No tasks recorded.");
  });
}

export function cmdSessionsSync(ctx: CmdCtx): void {
  withProject((p) => {
    const sessionId = opt(ctx, "session");
    if (sessionId) p.store.touchSync(sessionId);
    const snapshot = exportProjectState(p);
    console.log(`Synchronized. Exported snapshot at event seq ${String(snapshot.lastEventSeq)}; journal + CURRENT_STATUS.md refreshed.`);
  });
}

export function cmdSessionsConflicts(ctx: CmdCtx): void {
  withProject((p) => {
    if (has(ctx, "resolve")) {
      const id = opt(ctx, "resolve") as string;
      p.store.resolveConflict(id, opt(ctx, "resolution") ?? "resolved by user");
      console.log(`Conflict ${id} resolved.`);
      return;
    }
    const conflicts = p.store.listConflicts(opt(ctx, "status"));
    if (ctx.json) { print(ctx, "", conflicts); return; }
    if (!conflicts.length) console.log("No conflicts recorded.");
    for (const c of conflicts) {
      console.log(`- ${String(c.conflict_id)} [${String(c.status)}/${String(c.severity)}] resources=${JSON.stringify(c.resources)} sessions=${JSON.stringify(c.sessions)}`);
      if (c.suggested_resolution) console.log(`  suggested: ${String(c.suggested_resolution)}`);
    }
  });
}

export function cmdSessionsLocks(ctx: CmdCtx): void {
  const sub = pos(ctx, 0);
  withProject((p) => {
    if (sub === "list" || sub === undefined) {
      const locks = p.store.listLocks();
      if (ctx.json) { print(ctx, "", locks); return; }
      if (!locks.length) console.log("No active locks.");
      for (const l of locks) console.log(`- ${l.resource_key} (${l.mode}/${l.lock_kind}) held by ${l.session_id} until ${l.expires_at}`);
      return;
    }
    if (sub === "acquire") {
      const resource = requireArg(ctx, 1, "resource key");
      const sessionId = opt(ctx, "session") ?? requireArg(ctx, 2, "--session <id>");
      const mode = (opt(ctx, "mode") ?? "exclusive") as "shared" | "exclusive";
      if (!["shared", "exclusive"].includes(mode)) throw new TutrexError("--mode must be shared|exclusive", "E_USAGE", EXIT.USAGE);
      const leaseMinutes = Number(opt(ctx, "lease-minutes") ?? 5);
      const lock = p.store.acquireLock(resource, mode, sessionId, {
        taskId: opt(ctx, "task"),
        leaseMs: Math.max(1, leaseMinutes) * 60000,
        kind: has(ctx, "execution") ? "execution" : "state",
      });
      console.log(`Lock acquired: ${resource} (${lock.mode}) until ${lock.expires_at}. Renew with \`tutrex sessions locks renew\` before expiry.`);
      return;
    }
    if (sub === "release") {
      const resource = requireArg(ctx, 1, "resource key");
      const sessionId = opt(ctx, "session") ?? requireArg(ctx, 2, "--session <id>");
      p.store.releaseLock(resource, sessionId);
      console.log(`Lock released: ${resource}.`);
      return;
    }
    if (sub === "renew") {
      const resource = requireArg(ctx, 1, "resource key");
      const sessionId = opt(ctx, "session") ?? requireArg(ctx, 2, "--session <id>");
      const leaseMinutes = Number(opt(ctx, "lease-minutes") ?? 5);
      const lock = p.store.renewLock(resource, sessionId, Math.max(1, leaseMinutes) * 60000);
      console.log(`Lock renewed: ${resource} until ${lock.expires_at}.`);
      return;
    }
    if (sub === "reconcile") {
      const resource = requireArg(ctx, 1, "resource key");
      const sessionId = opt(ctx, "session") ?? requireArg(ctx, 2, "--session <id>");
      const note = opt(ctx, "note") ?? requireArg(ctx, 3, "--note <what you verified>");
      p.store.reconcileLock(resource, sessionId, note);
      console.log(`Execution lock reconciled and released: ${resource}. Its task was marked uncertain for verification.`);
      return;
    }
    throw new TutrexError(`unknown locks subcommand "${sub}" (list|acquire|release|renew|reconcile)`, "E_USAGE", EXIT.USAGE);
  });
}

export function cmdSessionsBudget(ctx: CmdCtx): void {
  const sub = pos(ctx, 0);
  withProject((p) => {
    if (sub === "set") {
      const key = requireArg(ctx, 1, "budget key");
      const limit = Number(requireArg(ctx, 2, "limit"));
      if (!Number.isFinite(limit) || limit < 0) throw new TutrexError("budget limit must be a non-negative number", "E_USAGE", EXIT.USAGE);
      p.store.setBudget(key, limit);
      console.log(`Budget "${key}" set to ${limit}.`);
      return;
    }
    if (sub === "consume") {
      const key = requireArg(ctx, 1, "budget key");
      const amount = Number(opt(ctx, "amount") ?? pos(ctx, 2) ?? 1);
      const r = p.store.consumeBudget(key, amount);
      console.log(`Budget "${key}": used ${r.used}/${r.limit}.`);
      return;
    }
    if (sub === "list" || sub === undefined) {
      const budgets = p.store.getBudgets();
      if (ctx.json) { print(ctx, "", budgets); return; }
      if (!budgets.length) console.log("No budgets configured. Set one with `tutrex sessions budget set requests-per-minute 60`.");
      for (const b of budgets) console.log(`- ${b.key}: ${b.used}/${b.limit}`);
      return;
    }
    throw new TutrexError(`unknown budget subcommand "${sub}"`, "E_USAGE", EXIT.USAGE);
  });
}

export function cmdSessionsStop(ctx: CmdCtx): void {
  withProject((p) => {
    if (has(ctx, "clear")) {
      p.store.setStopped(false, "", opt(ctx, "session"));
      console.log("Project stop cleared. Sessions must revalidate scope before resuming gated work.");
    } else {
      const reason = opt(ctx, "reason") ?? "stopped by user";
      p.store.setStopped(true, reason, opt(ctx, "session"));
      console.log(`Project STOPPED: ${reason}\nAll sessions should halt gated work. Clear with \`tutrex sessions stop --clear\`.`);
    }
  });
}

export function cmdSessionsSweep(ctx: CmdCtx): void {
  const ttlMinutes = Number(opt(ctx, "ttl-minutes") ?? 15);
  withProject((p) => {
    const swept = p.store.sweepStaleSessions(Math.max(1, ttlMinutes) * 60000);
    console.log(`Stale-session sweep: ${swept} session(s) marked needs_reconciliation. Their locks/tasks are NOT auto-freed; reconcile explicitly.`);
  });
}

export { SESSION_STATUSES };
