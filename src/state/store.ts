import * as fs from "node:fs";
import * as path from "node:path";
import { createRequire } from "node:module";
import type { DatabaseSync as DatabaseSyncCtor } from "node:sqlite";

type DbInstance = InstanceType<typeof DatabaseSyncCtor>;

/**
 * Load node:sqlite lazily and suppress its Node 22 ExperimentalWarning
 * (the bundled Node 26 runtime does not warn). Correctness never depends
 * on the warning; this only keeps CLI stderr clean on dev runtimes.
 */
function loadDatabaseSync(): typeof DatabaseSyncCtor {
  const req = createRequire(import.meta.url);
  const original = process.emitWarning.bind(process);
  process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
    const message = typeof warning === "string" ? warning : warning?.message ?? "";
    if (message.includes("SQLite")) return;
    return (original as (...a: unknown[]) => void)(warning, ...rest);
  }) as typeof process.emitWarning;
  try {
    return (req("node:sqlite") as { DatabaseSync: typeof DatabaseSyncCtor }).DatabaseSync;
  } finally {
    process.emitWarning = original;
  }
}
import { TutrexError, newId, nowIso, EXIT } from "../errors.js";
import { atomicWriteFile, sha256, writeJsonFile } from "../atomic.js";
import { redactValue, redactSecrets } from "../redact.js";
import { tutrexDir } from "../paths.js";
import type { ScopeConfig } from "../scope.js";

export type SessionStatus =
  | "initializing" | "idle" | "planning" | "active" | "waiting"
  | "approval_required" | "blocked" | "completing" | "completed"
  | "failed" | "interrupted" | "needs_reconciliation";

export const SESSION_STATUSES: SessionStatus[] = [
  "initializing", "idle", "planning", "active", "waiting",
  "approval_required", "blocked", "completing", "completed",
  "failed", "interrupted", "needs_reconciliation",
];

export type TaskStatus =
  | "proposed" | "pending" | "assigned" | "in_progress" | "blocked"
  | "completed" | "failed" | "cancelled" | "uncertain";

export interface SessionRow {
  session_id: string;
  project_id: string;
  title: string | null;
  agent: string | null;
  role: string | null;
  task_id: string | null;
  status: string;
  assets: string;
  learning_mode: number | null;
  created_at: string;
  last_heartbeat: string;
  last_sync_at: string | null;
  owner_info: string | null;
}

export interface TaskRow {
  task_id: string;
  objective: string;
  session_id: string | null;
  status: string;
  phase: string | null;
  assets: string;
  prerequisites: string;
  dependencies: string;
  approvals: string;
  expected_outputs: string;
  resources: string;
  conflict_class: string;
  completion_criteria: string | null;
  learning_mode: number | null;
  artifacts: string;
  created_at: string;
  updated_at: string;
}

export interface LockRow {
  resource_key: string;
  mode: string;
  session_id: string;
  task_id: string | null;
  lock_kind: string;
  acquired_at: string;
  heartbeat_at: string;
  expires_at: string;
}

export interface EventRow {
  seq: number;
  event_id: string;
  type: string;
  session_id: string | null;
  task_id: string | null;
  payload: string;
  prev_hash: string;
  hash: string;
  created_at: string;
}

const MIGRATIONS: string[] = [
  `
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS documents (kind TEXT PRIMARY KEY, data TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS sessions (
    session_id TEXT PRIMARY KEY, project_id TEXT NOT NULL, title TEXT, agent TEXT, role TEXT,
    task_id TEXT, status TEXT NOT NULL, assets TEXT NOT NULL DEFAULT '[]',
    learning_mode INTEGER, created_at TEXT NOT NULL, last_heartbeat TEXT NOT NULL,
    last_sync_at TEXT, owner_info TEXT);
  CREATE TABLE IF NOT EXISTS tasks (
    task_id TEXT PRIMARY KEY, objective TEXT NOT NULL, session_id TEXT, status TEXT NOT NULL,
    phase TEXT, assets TEXT NOT NULL DEFAULT '[]', prerequisites TEXT NOT NULL DEFAULT '[]',
    dependencies TEXT NOT NULL DEFAULT '[]', approvals TEXT NOT NULL DEFAULT '[]',
    expected_outputs TEXT NOT NULL DEFAULT '[]', resources TEXT NOT NULL DEFAULT '[]',
    conflict_class TEXT NOT NULL DEFAULT 'none', completion_criteria TEXT,
    learning_mode INTEGER, artifacts TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS locks (
    resource_key TEXT NOT NULL, mode TEXT NOT NULL, session_id TEXT NOT NULL, task_id TEXT,
    lock_kind TEXT NOT NULL DEFAULT 'state', acquired_at TEXT NOT NULL, heartbeat_at TEXT NOT NULL, expires_at TEXT NOT NULL, PRIMARY KEY(resource_key, session_id));
  CREATE TABLE IF NOT EXISTS events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, event_id TEXT UNIQUE NOT NULL, type TEXT NOT NULL,
    session_id TEXT, task_id TEXT, payload TEXT NOT NULL, prev_hash TEXT NOT NULL, hash TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS conflicts (
    conflict_id TEXT PRIMARY KEY, sessions TEXT NOT NULL DEFAULT '[]', tasks TEXT NOT NULL DEFAULT '[]',
    resources TEXT NOT NULL DEFAULT '[]', severity TEXT NOT NULL DEFAULT 'high', status TEXT NOT NULL DEFAULT 'open',
    suggested_resolution TEXT, resolution TEXT, created_at TEXT NOT NULL, resolved_at TEXT);
  CREATE TABLE IF NOT EXISTS approvals (
    approval_id TEXT PRIMARY KEY, session_id TEXT, task_id TEXT, action TEXT NOT NULL, resource TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending', granted_by TEXT, requested_at TEXT NOT NULL, decided_at TEXT, expires_at TEXT);
  CREATE TABLE IF NOT EXISTS budgets (key TEXT PRIMARY KEY, limit_value INTEGER NOT NULL, used_value INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS findings (
    finding_id TEXT PRIMARY KEY, data TEXT NOT NULL, status TEXT NOT NULL, severity TEXT, asset TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  `,
  // v2: composite lock PK so multiple sessions can hold SHARED locks on one resource.
  `
  CREATE TABLE IF NOT EXISTS locks_new (
    resource_key TEXT NOT NULL, mode TEXT NOT NULL, session_id TEXT NOT NULL, task_id TEXT,
    lock_kind TEXT NOT NULL DEFAULT 'state', acquired_at TEXT NOT NULL, heartbeat_at TEXT NOT NULL,
    expires_at TEXT NOT NULL, PRIMARY KEY(resource_key, session_id));
  INSERT OR IGNORE INTO locks_new SELECT * FROM locks;
  DROP TABLE locks;
  ALTER TABLE locks_new RENAME TO locks;
  `,
  // v3: finding graph edges (Finding Graph & Attack-Chain Intelligence).
  // Findings stay the JSON-blob source of truth; links are normalized edges so
  // chains/cycles/keystones can be computed deterministically.
  `
  CREATE TABLE IF NOT EXISTS finding_links (
    link_id TEXT PRIMARY KEY, from_finding TEXT NOT NULL, to_finding TEXT NOT NULL,
    link_type TEXT NOT NULL, status TEXT NOT NULL, confidence REAL,
    data TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    UNIQUE(from_finding, to_finding, link_type));
  CREATE INDEX IF NOT EXISTS idx_finding_links_from ON finding_links(from_finding);
  CREATE INDEX IF NOT EXISTS idx_finding_links_to ON finding_links(to_finding);
  CREATE INDEX IF NOT EXISTS idx_finding_links_status ON finding_links(status);
  `,
  // v4: approvals may be bound to the scope hash they were granted against,
  // so a later scope edit invalidates approvals for the old scope (audit rows
  // are kept, flipped to revoked — never deleted).
  `
  ALTER TABLE approvals ADD COLUMN scope_hash TEXT;
  `,
];

function parseJson<T>(text: string, fallback: T): T {
  try { return JSON.parse(text) as T; } catch { return fallback; }
}

export class Store {
  readonly projectDir: string;
  readonly dbPath: string;
  private db!: DbInstance;

  constructor(projectDir: string) {
    this.projectDir = path.resolve(projectDir);
    this.dbPath = path.join(tutrexDir(this.projectDir), "coordination", "coordination.db");
  }

  open(): this {
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    const DatabaseSync = loadDatabaseSync();
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec("PRAGMA journal_mode=WAL;");
    this.db.exec("PRAGMA busy_timeout=5000;");
    this.db.exec("PRAGMA foreign_keys=ON;");
    this.db.exec("PRAGMA synchronous=FULL;");
    this.migrate();
    return this;
  }

  close(): void {
    try { this.db.close(); } catch { /* already closed */ }
  }

  private migrate(): void {
    const row = this.db.prepare("PRAGMA user_version").get() as { user_version?: number } | undefined;
    const current = Number(row?.user_version ?? 0);
    for (let v = current; v < MIGRATIONS.length; v++) {
      this.db.exec("BEGIN IMMEDIATE");
      try {
        this.db.exec(MIGRATIONS[v]);
        this.db.exec(`PRAGMA user_version=${v + 1}`);
        this.db.exec("COMMIT");
      } catch (e) {
        this.db.exec("ROLLBACK");
        throw e;
      }
    }
  }

  transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const out = fn();
      this.db.exec("COMMIT");
      return out;
    } catch (e) {
      try { this.db.exec("ROLLBACK"); } catch { /* ignore */ }
      throw e;
    }
  }

  integrityCheck(): string {
    const rows = this.db.prepare("PRAGMA integrity_check").all() as Array<Record<string, unknown>>;
    const first = rows[0] ? Object.values(rows[0])[0] : null;
    return String(first ?? "unknown");
  }

  // ---- meta / documents -------------------------------------------------
  getMeta(key: string): string | null {
    const row = this.db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  setMeta(key: string, value: string): void {
    this.db.prepare("INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, value);
  }

  getDoc<T>(kind: string): T | null {
    const row = this.db.prepare("SELECT data FROM documents WHERE kind = ?").get(kind) as { data: string } | undefined;
    return row ? parseJson<T>(row.data, null as T) : null;
  }

  putDoc(kind: string, data: unknown): void {
    const now = nowIso();
    this.db.prepare(
      "INSERT INTO documents(kind,data,version,updated_at) VALUES(?,?,1,?) ON CONFLICT(kind) DO UPDATE SET data=excluded.data, version=version+1, updated_at=excluded.updated_at",
    ).run(kind, JSON.stringify(redactValue(data)), now);
  }

  // ---- events (hash-chained, append-only) --------------------------------
  recordEvent(type: string, payload: unknown, opts: { sessionId?: string | null; taskId?: string | null } = {}): EventRow {
    return this.transaction(() => this.recordEventTx(type, payload, opts));
  }

  recordEventTx(type: string, payload: unknown, opts: { sessionId?: string | null; taskId?: string | null } = {}): EventRow {
    const last = this.db.prepare("SELECT hash FROM events ORDER BY seq DESC LIMIT 1").get() as { hash: string } | undefined;
    const prevHash = last?.hash ?? "GENESIS";
    const ts = nowIso();
    const id = newId("evt");
    const body = JSON.stringify(redactValue(payload ?? {}));
    const hash = sha256(`${prevHash}\n${id}\n${ts}\n${type}\n${body}`);
    const info = this.db.prepare(
      "INSERT INTO events(event_id,type,session_id,task_id,payload,prev_hash,hash,created_at) VALUES(?,?,?,?,?,?,?,?)",
    ).run(id, type, opts.sessionId ?? null, opts.taskId ?? null, body, prevHash, hash, ts);
    const seq = Number(info.lastInsertRowid);
    return { seq, event_id: id, type, session_id: opts.sessionId ?? null, task_id: opts.taskId ?? null, payload: body, prev_hash: prevHash, hash, created_at: ts };
  }

  listEvents(afterSeq = 0, limit = 200): EventRow[] {
    return this.db.prepare("SELECT * FROM events WHERE seq > ? ORDER BY seq ASC LIMIT ?").all(afterSeq, limit) as unknown as EventRow[];
  }

  lastEventSeq(): number {
    const row = this.db.prepare("SELECT COALESCE(MAX(seq),0) AS s FROM events").get() as { s: number };
    return Number(row.s);
  }

  verifyEventChain(): { ok: boolean; checked: number; brokenAt?: number } {
    const rows = this.listEvents(0, 100000);
    let prev = "GENESIS";
    for (const r of rows) {
      if (r.prev_hash !== prev) return { ok: false, checked: rows.length, brokenAt: r.seq };
      const expect = sha256(`${r.prev_hash}\n${r.event_id}\n${r.created_at}\n${r.type}\n${r.payload}`);
      if (expect !== r.hash) return { ok: false, checked: rows.length, brokenAt: r.seq };
      prev = r.hash;
    }
    return { ok: true, checked: rows.length };
  }

  // ---- sessions ----------------------------------------------------------
  registerSession(input: {
    sessionId: string; projectId: string; title?: string; agent?: string; role?: string;
    assets?: string[]; ownerInfo?: string;
  }): SessionRow {
    const now = nowIso();
    return this.transaction(() => {
      const existing = this.getSessionTx(input.sessionId);
      if (existing) {
        this.db.prepare("UPDATE sessions SET last_heartbeat=?, status=CASE WHEN status='needs_reconciliation' THEN status ELSE 'idle' END WHERE session_id=?")
          .run(now, input.sessionId);
        this.recordEventTx("SessionHeartbeat", { resumed: true }, { sessionId: input.sessionId });
        return this.getSessionTx(input.sessionId)!;
      }
      this.db.prepare(
        "INSERT INTO sessions(session_id,project_id,title,agent,role,task_id,status,assets,created_at,last_heartbeat,owner_info) VALUES(?,?,?,?,?,NULL,?,?,?,?,?)",
      ).run(input.sessionId, input.projectId, input.title ?? null, input.agent ?? null, input.role ?? null, "initializing",
        JSON.stringify(input.assets ?? []), now, now, input.ownerInfo ?? null);
      this.recordEventTx("SessionRegistered", { agent: input.agent ?? null, role: input.role ?? null }, { sessionId: input.sessionId });
      return this.getSessionTx(input.sessionId)!;
    });
  }

  /** Restore a session row during snapshot recovery (no event recorded). */
  restoreSession(input: {
    sessionId: string; projectId: string; title?: string | null; agent?: string | null;
    role?: string | null; taskId?: string | null; status: string; assets: string[];
    learningMode?: boolean | null; createdAt: string; lastHeartbeat: string; lastSyncAt?: string | null;
  }): void {
    this.db.prepare(
      "INSERT OR IGNORE INTO sessions(session_id,project_id,title,agent,role,task_id,status,assets,learning_mode,created_at,last_heartbeat,last_sync_at,owner_info) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,NULL)",
    ).run(input.sessionId, input.projectId, input.title ?? null, input.agent ?? null, input.role ?? null,
      input.taskId ?? null, input.status, JSON.stringify(input.assets),
      input.learningMode === undefined || input.learningMode === null ? null : input.learningMode ? 1 : 0,
      input.createdAt, input.lastHeartbeat, input.lastSyncAt ?? null);
  }

  /** Restore a task row during snapshot recovery, preserving status/owner. */
  restoreTask(t: {
    taskId: string; objective: string; sessionId?: string | null; status: string; phase?: string | null;
    assets: string[]; prerequisites: string[]; dependencies: string[]; approvals: string[];
    expectedOutputs: string[]; resources: string[]; conflictClass: string;
    completionCriteria?: string | null; learningMode?: boolean | null; artifacts: string[];
    createdAt: string; updatedAt: string;
  }): void {
    this.db.prepare(
      `INSERT OR IGNORE INTO tasks(task_id,objective,session_id,status,phase,assets,prerequisites,dependencies,approvals,expected_outputs,resources,conflict_class,completion_criteria,learning_mode,artifacts,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(t.taskId, t.objective, t.sessionId ?? null, t.status, t.phase ?? null,
      JSON.stringify(t.assets), JSON.stringify(t.prerequisites), JSON.stringify(t.dependencies),
      JSON.stringify(t.approvals), JSON.stringify(t.expectedOutputs), JSON.stringify(t.resources),
      t.conflictClass, t.completionCriteria ?? null,
      t.learningMode === undefined || t.learningMode === null ? null : t.learningMode ? 1 : 0,
      JSON.stringify(t.artifacts), t.createdAt, t.updatedAt);
  }

  getSessionTx(sessionId: string): SessionRow | null {
    return (this.db.prepare("SELECT * FROM sessions WHERE session_id = ?").get(sessionId) as SessionRow | undefined) ?? null;
  }
  getSession(sessionId: string): SessionRow | null { return this.getSessionTx(sessionId); }

  listSessions(): SessionRow[] {
    return this.db.prepare("SELECT * FROM sessions ORDER BY created_at DESC").all() as unknown as SessionRow[];
  }

  heartbeat(sessionId: string, status?: string, taskId?: string): SessionRow {
    const s = this.getSession(sessionId);
    if (!s) throw new TutrexError(`unknown session "${sessionId}"`, "E_NOT_FOUND");
    if (status !== undefined && !SESSION_STATUSES.includes(status as SessionStatus)) {
      throw new TutrexError(`invalid session status "${status}"`, "E_VALIDATION");
    }
    const now = nowIso();
    this.transaction(() => {
      if (status !== undefined || taskId !== undefined) {
        this.db.prepare("UPDATE sessions SET last_heartbeat=?, status=COALESCE(?,status), task_id=COALESCE(?,task_id) WHERE session_id=?")
          .run(now, status ?? null, taskId ?? null, sessionId);
      } else {
        this.db.prepare("UPDATE sessions SET last_heartbeat=? WHERE session_id=?").run(now, sessionId);
      }
      this.recordEventTx("SessionHeartbeat", status ? { status } : {}, { sessionId, taskId: taskId ?? s.task_id ?? undefined });
    });
    return this.getSession(sessionId)!;
  }

  setSessionStatus(sessionId: string, status: string): SessionRow {
    return this.heartbeat(sessionId, status);
  }

  setSessionLearning(sessionId: string, enabled: boolean): void {
    this.db.prepare("UPDATE sessions SET learning_mode=? WHERE session_id=?").run(enabled ? 1 : 0, sessionId);
  }

  touchSync(sessionId: string): void {
    this.db.prepare("UPDATE sessions SET last_sync_at=? WHERE session_id=?").run(nowIso(), sessionId);
  }

  setTaskLearning(taskId: string, enabled: boolean): void {
    this.db.prepare("UPDATE tasks SET learning_mode=?, updated_at=? WHERE task_id=?").run(enabled ? 1 : 0, nowIso(), taskId);
  }

  /** Mark long-silent active sessions as needing reconciliation. Returns count. */
  sweepStaleSessions(ttlMs: number): number {
    const cutoff = new Date(Date.now() - ttlMs).toISOString();
    return this.transaction(() => {
      const rows = this.db.prepare(
        "SELECT session_id FROM sessions WHERE last_heartbeat < ? AND status NOT IN ('completed','failed','needs_reconciliation','interrupted')",
      ).all(cutoff) as Array<{ session_id: string }>;
      for (const r of rows) {
        this.db.prepare("UPDATE sessions SET status='needs_reconciliation' WHERE session_id=?").run(r.session_id);
        this.recordEventTx("SessionInterrupted", { reason: "heartbeat_expired", cutoff }, { sessionId: r.session_id });
      }
      return rows.length;
    });
  }

  // ---- tasks -------------------------------------------------------------
  createTask(input: {
    taskId: string; objective: string; phase?: string; assets?: string[];
    prerequisites?: string[]; dependencies?: string[]; approvals?: string[];
    expectedOutputs?: string[]; resources?: string[]; conflictClass?: string;
    completionCriteria?: string; sessionId?: string | null; learningMode?: boolean | null;
  }): TaskRow {
    const now = nowIso();
    return this.transaction(() => {
      if (this.getTaskTx(input.taskId)) throw new TutrexError(`task "${input.taskId}" already exists`, "E_CONFLICT", EXIT.CONFLICT);
      this.db.prepare(
        `INSERT INTO tasks(task_id,objective,session_id,status,phase,assets,prerequisites,dependencies,approvals,expected_outputs,resources,conflict_class,completion_criteria,learning_mode,artifacts,created_at,updated_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        input.taskId, input.objective, input.sessionId ?? null, input.sessionId ? "assigned" : "pending",
        input.phase ?? null, JSON.stringify(input.assets ?? []), JSON.stringify(input.prerequisites ?? []),
        JSON.stringify(input.dependencies ?? []), JSON.stringify(input.approvals ?? []),
        JSON.stringify(input.expectedOutputs ?? []), JSON.stringify(input.resources ?? []),
        input.conflictClass ?? "none", input.completionCriteria ?? null,
        input.learningMode === undefined || input.learningMode === null ? null : input.learningMode ? 1 : 0,
        "[]", now, now,
      );
      this.recordEventTx("TaskAssigned", { objective: redactSecrets(input.objective), phase: input.phase ?? null }, { taskId: input.taskId, sessionId: input.sessionId });
      return this.getTaskTx(input.taskId)!;
    });
  }

  getTaskTx(taskId: string): TaskRow | null {
    return (this.db.prepare("SELECT * FROM tasks WHERE task_id = ?").get(taskId) as TaskRow | undefined) ?? null;
  }
  getTask(taskId: string): TaskRow | null { return this.getTaskTx(taskId); }

  listTasks(status?: string): TaskRow[] {
    if (status) return this.db.prepare("SELECT * FROM tasks WHERE status = ? ORDER BY created_at DESC").all(status) as unknown as TaskRow[];
    return this.db.prepare("SELECT * FROM tasks ORDER BY created_at DESC").all() as unknown as TaskRow[];
  }

  /**
   * Claim/start a task for a session. Prevents duplicate assignment and
   * detects conflicting active work on the same asset (exclusive class).
   */
  claimTask(taskId: string, sessionId: string): TaskRow {
    // Conflict records must COMMIT before the error is thrown, so the
    // transaction returns a dummy value and the error fires after commit.
    let pendingError: TutrexError | null = null;
    const result = this.transaction(() => {
      const task = this.getTaskTx(taskId);
      if (!task) throw new TutrexError(`unknown task "${taskId}"`, "E_NOT_FOUND");
      const session = this.getSessionTx(sessionId);
      if (!session) throw new TutrexError(`unknown session "${sessionId}" — register it first`, "E_NOT_FOUND");
      if (task.session_id && task.session_id !== sessionId && !["completed", "failed", "cancelled"].includes(task.status)) {
        throw new TutrexError(`task "${taskId}" is already owned by session "${task.session_id}"`, "E_CONFLICT", EXIT.CONFLICT);
      }
      // dependency check
      const deps = parseJson<string[]>(task.dependencies, []);
      for (const dep of deps) {
        const depTask = this.getTaskTx(dep);
        if (!depTask || depTask.status !== "completed") {
          throw new TutrexError(`prerequisite task "${dep}" is not completed`, "E_CONFLICT", EXIT.CONFLICT);
        }
      }
      // asset conflict check for exclusive work
      if (task.conflict_class === "exclusive" || task.conflict_class === "asset") {
        const myAssets = parseJson<string[]>(task.assets, []);
        const others = this.db.prepare(
          "SELECT task_id,session_id,assets FROM tasks WHERE status IN ('assigned','in_progress') AND task_id != ? AND session_id IS NOT NULL AND session_id != ?",
        ).all(taskId, sessionId) as Array<{ task_id: string; session_id: string; assets: string }>;
        for (const o of others) {
          const overlap = parseJson<string[]>(o.assets, []).filter((a) => myAssets.includes(a));
          if (overlap.length > 0) {
            const conflictId = this.createConflictTx({
              sessions: [sessionId, o.session_id], tasks: [taskId, o.task_id],
              resources: overlap, severity: "high",
              suggestedResolution: "serialize: one session must complete or hand off its task first",
            });
            pendingError = new TutrexError(
              `conflict ${conflictId}: asset(s) ${overlap.join(", ")} already under exclusive work by task "${o.task_id}"`,
              "E_CONFLICT", EXIT.CONFLICT,
            );
            return task;
          }
        }
      }
      this.db.prepare("UPDATE tasks SET session_id=?, status='in_progress', updated_at=? WHERE task_id=?")
        .run(sessionId, nowIso(), taskId);
      this.db.prepare("UPDATE sessions SET task_id=?, status='active', last_heartbeat=? WHERE session_id=?")
        .run(taskId, nowIso(), sessionId);
      this.recordEventTx("TaskStarted", { assets: parseJson(task.assets, []) }, { sessionId, taskId });
      return this.getTaskTx(taskId)!;
    });
    if (pendingError) throw pendingError;
    return result;
  }

  setTaskStatus(taskId: string, status: TaskStatus, opts: { sessionId?: string; note?: string; artifacts?: string[] } = {}): TaskRow {
    return this.transaction(() => {
      const task = this.getTaskTx(taskId);
      if (!task) throw new TutrexError(`unknown task "${taskId}"`, "E_NOT_FOUND");
      if (opts.sessionId && task.session_id && task.session_id !== opts.sessionId) {
        throw new TutrexError(`task "${taskId}" is owned by session "${task.session_id}"`, "E_CONFLICT", EXIT.CONFLICT);
      }
      const now = nowIso();
      const artifacts = opts.artifacts ? JSON.stringify(opts.artifacts) : task.artifacts;
      this.db.prepare("UPDATE tasks SET status=?, artifacts=?, updated_at=? WHERE task_id=?").run(status, artifacts, now, taskId);
      const type = status === "completed" ? "TaskCompleted" : status === "failed" ? "TaskFailed" : status === "blocked" ? "TaskBlocked" : "TaskStarted";
      this.recordEventTx(type, { status, note: opts.note ? redactSecrets(opts.note) : undefined, artifacts: opts.artifacts }, { sessionId: opts.sessionId ?? task.session_id, taskId });
      if (["completed", "failed", "cancelled"].includes(status) && task.session_id) {
        this.db.prepare("UPDATE sessions SET task_id=NULL, status='idle', last_heartbeat=? WHERE session_id=? AND task_id=?")
          .run(now, task.session_id, taskId);
      }
      return this.getTaskTx(taskId)!;
    });
  }

  handoffTask(taskId: string, fromSession: string, toSession: string): TaskRow {
    return this.transaction(() => {
      const task = this.getTaskTx(taskId);
      if (!task) throw new TutrexError(`unknown task "${taskId}"`, "E_NOT_FOUND");
      if (!this.getSessionTx(toSession)) throw new TutrexError(`unknown target session "${toSession}"`, "E_NOT_FOUND");
      this.db.prepare("UPDATE tasks SET session_id=?, updated_at=? WHERE task_id=?").run(toSession, nowIso(), taskId);
      this.db.prepare("UPDATE sessions SET task_id=NULL, status='idle' WHERE session_id=? AND task_id=?").run(fromSession, taskId);
      this.db.prepare("UPDATE sessions SET task_id=?, status='active' WHERE session_id=?").run(taskId, toSession);
      this.recordEventTx("HandoffCompleted", { from: fromSession, to: toSession }, { sessionId: toSession, taskId });
      return this.getTaskTx(taskId)!;
    });
  }

  // ---- locks / leases ------------------------------------------------------
  acquireLock(resourceKey: string, mode: "shared" | "exclusive", sessionId: string, opts: { taskId?: string; leaseMs?: number; kind?: string } = {}): LockRow {
    const leaseMs = opts.leaseMs ?? 5 * 60 * 1000;
    // Conflicts must commit before throwing (see claimTask).
    let pendingError: TutrexError | null = null;
    const result = this.transaction(() => {
      const now = new Date();
      const nowIsoStr = now.toISOString();
      const rows = this.db.prepare("SELECT * FROM locks WHERE resource_key = ?").all(resourceKey) as unknown as LockRow[];
      const active: LockRow[] = [];
      for (const row of rows) {
        const expired = new Date(row.expires_at).getTime() < now.getTime();
        if (!expired) { active.push(row); continue; }
        if (row.lock_kind === "execution" && row.session_id !== sessionId) {
          // Expired execution lock: never blind-steal. Require reconciliation.
          const conflictId = this.createConflictTx({
            sessions: [sessionId, row.session_id], tasks: [opts.taskId, row.task_id].filter(Boolean) as string[],
            resources: [resourceKey], severity: "critical",
            suggestedResolution: "reconcile the prior operation's real status, then run `tutrex sessions locks reconcile <resource>`",
          });
          this.recordEventTx("ConflictDetected", { conflictId, resourceKey, reason: "expired execution lock" }, { sessionId, taskId: opts.taskId });
          pendingError = new TutrexError(
            `resource "${resourceKey}" has an expired EXECUTION lock from session "${row.session_id}" requiring reconciliation (conflict ${conflictId})`,
            "E_CONFLICT", EXIT.CONFLICT,
          );
          return row; // dummy; thrown after commit
        }
        this.db.prepare("DELETE FROM locks WHERE resource_key = ? AND session_id = ?").run(resourceKey, row.session_id);
        this.recordEventTx("ResourceReleased", { resourceKey, reason: "expired lease reaped", from: row.session_id }, { sessionId });
      }
      const own = active.find((r) => r.session_id === sessionId);
      if (own) {
        const exp = new Date(now.getTime() + leaseMs).toISOString();
        this.db.prepare("UPDATE locks SET heartbeat_at=?, expires_at=? WHERE resource_key=? AND session_id=?").run(nowIsoStr, exp, resourceKey, sessionId);
        return this.db.prepare("SELECT * FROM locks WHERE resource_key = ? AND session_id = ?").get(resourceKey, sessionId) as unknown as LockRow;
      }
      const blockedBy = active.find((r) => r.session_id !== sessionId && (mode === "exclusive" || r.mode === "exclusive"));
      if (blockedBy) {
        const conflictId = this.createConflictTx({
          sessions: [sessionId, blockedBy.session_id], tasks: [opts.taskId, blockedBy.task_id].filter(Boolean) as string[],
          resources: [resourceKey], severity: "high",
          suggestedResolution: "wait for the holder or coordinate a handoff; do not run conflicting work in parallel",
        });
        pendingError = new TutrexError(`resource "${resourceKey}" is ${blockedBy.mode}-locked by session "${blockedBy.session_id}" (conflict ${conflictId})`, "E_CONFLICT", EXIT.CONFLICT);
        return blockedBy; // dummy; thrown after commit
      }
      const expires = new Date(now.getTime() + leaseMs).toISOString();
      this.db.prepare(
        "INSERT INTO locks(resource_key,mode,session_id,task_id,lock_kind,acquired_at,heartbeat_at,expires_at) VALUES(?,?,?,?,?,?,?,?)",
      ).run(resourceKey, mode, sessionId, opts.taskId ?? null, opts.kind ?? "state", nowIsoStr, nowIsoStr, expires);
      this.recordEventTx("ResourceReserved", { resourceKey, mode, kind: opts.kind ?? "state", expiresAt: expires }, { sessionId, taskId: opts.taskId });
      return this.db.prepare("SELECT * FROM locks WHERE resource_key = ? AND session_id = ?").get(resourceKey, sessionId) as unknown as LockRow;
    });
    if (pendingError) throw pendingError;
    return result;
  }

  renewLock(resourceKey: string, sessionId: string, leaseMs = 5 * 60 * 1000): LockRow {
    const existing = this.db.prepare("SELECT * FROM locks WHERE resource_key = ? AND session_id = ?").get(resourceKey, sessionId) as unknown as LockRow | undefined;
    if (!existing) {
      const any = this.db.prepare("SELECT session_id FROM locks WHERE resource_key = ?").get(resourceKey);
      if (any) throw new TutrexError(`lock on "${resourceKey}" is owned by another session`, "E_CONFLICT", EXIT.CONFLICT);
      throw new TutrexError(`no lock on "${resourceKey}" held by this session`, "E_NOT_FOUND");
    }
    const now = new Date();
    this.db.prepare("UPDATE locks SET heartbeat_at=?, expires_at=? WHERE resource_key=? AND session_id=?")
      .run(now.toISOString(), new Date(now.getTime() + leaseMs).toISOString(), resourceKey, sessionId);
    return this.db.prepare("SELECT * FROM locks WHERE resource_key = ? AND session_id = ?").get(resourceKey, sessionId) as unknown as LockRow;
  }

  releaseLock(resourceKey: string, sessionId: string): void {
    this.transaction(() => {
      const existing = this.db.prepare("SELECT * FROM locks WHERE resource_key = ? AND session_id = ?").get(resourceKey, sessionId) as unknown as LockRow | undefined;
      if (!existing) {
        const any = this.db.prepare("SELECT session_id FROM locks WHERE resource_key = ?").get(resourceKey);
        if (any) throw new TutrexError(`lock on "${resourceKey}" is owned by another session`, "E_CONFLICT", EXIT.CONFLICT);
        throw new TutrexError(`no lock on "${resourceKey}" held by this session`, "E_NOT_FOUND");
      }
      this.db.prepare("DELETE FROM locks WHERE resource_key = ? AND session_id = ?").run(resourceKey, sessionId);
      this.recordEventTx("ResourceReleased", { resourceKey }, { sessionId, taskId: existing.task_id ?? undefined });
    });
  }

  /** Explicit reconciliation of expired execution locks after human/agent review. */
  reconcileLock(resourceKey: string, sessionId: string, note: string): void {
    this.transaction(() => {
      const rows = this.db.prepare("SELECT * FROM locks WHERE resource_key = ?").all(resourceKey) as unknown as LockRow[];
      const expiredExec = rows.filter((r) => r.lock_kind === "execution" && new Date(r.expires_at).getTime() < Date.now());
      if (expiredExec.length === 0) {
        if (rows.length === 0) throw new TutrexError(`no lock on "${resourceKey}"`, "E_NOT_FOUND");
        throw new TutrexError(`no expired EXECUTION lock on "${resourceKey}"; release active/state locks normally instead`, "E_CONFLICT", EXIT.CONFLICT);
      }
      for (const row of expiredExec) {
        if (row.task_id) {
          this.db.prepare("UPDATE tasks SET status='uncertain', updated_at=? WHERE task_id=?").run(nowIso(), row.task_id);
        }
        this.db.prepare("DELETE FROM locks WHERE resource_key = ? AND session_id = ?").run(resourceKey, row.session_id);
      }
      const open = this.db.prepare("SELECT conflict_id FROM conflicts WHERE status='open' AND resources LIKE ?").all(`%${resourceKey}%`) as Array<{ conflict_id: string }>;
      for (const c of open) {
        this.db.prepare("UPDATE conflicts SET status='resolved', resolution=?, resolved_at=? WHERE conflict_id=?")
          .run(`reconciled: ${redactSecrets(note)}`, nowIso(), c.conflict_id);
      }
      this.recordEventTx("ConflictResolved", { resourceKey, note: redactSecrets(note) }, { sessionId, taskId: expiredExec[0].task_id ?? undefined });
    });
  }

  listLocks(): LockRow[] {
    return this.db.prepare("SELECT * FROM locks ORDER BY resource_key").all() as unknown as LockRow[];
  }

  // ---- conflicts -----------------------------------------------------------
  createConflictTx(input: { sessions: string[]; tasks: string[]; resources: string[]; severity: string; suggestedResolution?: string }): string {
    const id = newId("cfx");
    this.db.prepare(
      "INSERT INTO conflicts(conflict_id,sessions,tasks,resources,severity,status,suggested_resolution,created_at) VALUES(?,?,?,?,?,'open',?,?)",
    ).run(id, JSON.stringify(input.sessions), JSON.stringify(input.tasks), JSON.stringify(input.resources), input.severity, input.suggestedResolution ?? null, nowIso());
    this.recordEventTx("ConflictDetected", { conflictId: id, resources: input.resources, severity: input.severity }, { sessionId: input.sessions[0] });
    return id;
  }

  listConflicts(status?: string): Array<Record<string, unknown>> {
    const rows = status
      ? (this.db.prepare("SELECT * FROM conflicts WHERE status = ? ORDER BY created_at DESC").all(status) as unknown as Array<Record<string, unknown>>)
      : (this.db.prepare("SELECT * FROM conflicts ORDER BY created_at DESC").all() as unknown as Array<Record<string, unknown>>);
    return rows.map((r) => ({
      ...r,
      sessions: parseJson(String(r.sessions), []),
      tasks: parseJson(String(r.tasks), []),
      resources: parseJson(String(r.resources), []),
    }));
  }

  resolveConflict(conflictId: string, resolution: string, sessionId?: string): void {
    this.transaction(() => {
      const row = this.db.prepare("SELECT conflict_id FROM conflicts WHERE conflict_id = ?").get(conflictId);
      if (!row) throw new TutrexError(`unknown conflict "${conflictId}"`, "E_NOT_FOUND");
      this.db.prepare("UPDATE conflicts SET status='resolved', resolution=?, resolved_at=? WHERE conflict_id=?")
        .run(redactSecrets(resolution), nowIso(), conflictId);
      this.recordEventTx("ConflictResolved", { conflictId, resolution: redactSecrets(resolution) }, { sessionId });
    });
  }

  // ---- approvals -----------------------------------------------------------
  createApproval(input: { action: string; resource: string; sessionId?: string; taskId?: string; expiresAt?: string; scopeHash?: string }): string {
    const id = newId("apr");
    this.db.prepare(
      "INSERT INTO approvals(approval_id,session_id,task_id,action,resource,status,requested_at,expires_at,scope_hash) VALUES(?,?,?,?,?,'pending',?,?,?)",
    ).run(id, input.sessionId ?? null, input.taskId ?? null, input.action, input.resource, nowIso(), input.expiresAt ?? null, input.scopeHash ?? null);
    return id;
  }

  decideApproval(approvalId: string, decision: "granted" | "denied", grantedBy = "user"): void {
    this.db.prepare("UPDATE approvals SET status=?, granted_by=?, decided_at=? WHERE approval_id=?")
      .run(decision, grantedBy, nowIso(), approvalId);
  }

  /**
   * Session-scoped approvals only ever satisfy the session they were granted
   * to (an omitted sessionId no longer matches them). When scopeHash is
   * given, the approval must have been granted against exactly that scope;
   * unbound (legacy) approvals do not satisfy a scoped check.
   */
  hasApproval(action: string, resource: string, sessionId?: string | null, scopeHash?: string): boolean {
    const rows = this.db.prepare(
      "SELECT status,expires_at,session_id,scope_hash FROM approvals WHERE action=? AND resource=? AND status='granted' ORDER BY decided_at DESC",
    ).all(action, resource) as Array<{ expires_at: string | null; session_id: string | null; scope_hash: string | null }>;
    return rows.some((r) =>
      (!r.session_id || r.session_id === sessionId) &&
      (scopeHash === undefined || r.scope_hash === scopeHash) &&
      (!r.expires_at || new Date(r.expires_at) > new Date()));
  }

  /** Revoke granted approvals bound to any scope other than the current one. Returns the count flipped (rows are kept for audit). */
  revokeStaleApprovals(currentScopeHash: string): number {
    const info = this.db.prepare(
      "UPDATE approvals SET status='revoked', decided_at=? WHERE status='granted' AND scope_hash IS NOT NULL AND scope_hash<>?",
    ).run(nowIso(), currentScopeHash);
    return Number(info.changes);
  }

  /** Latest decision for an action+resource (opt-in/opt-out semantics need recency, not any-ever-granted). */
  latestApprovalDecision(action: string, resource: string): { status: string; approvalId: string; decidedAt: string | null } | null {
    const row = this.db.prepare(
      "SELECT approval_id,status,decided_at FROM approvals WHERE action=? AND resource=? ORDER BY COALESCE(decided_at,requested_at) DESC LIMIT 1",
    ).get(action, resource) as { approval_id: string; status: string; decided_at: string | null } | undefined;
    return row ? { status: row.status, approvalId: row.approval_id, decidedAt: row.decided_at } : null;
  }

  // ---- budgets / stop --------------------------------------------------------
  setBudget(key: string, limit: number): void {
    if (!Number.isInteger(limit) || limit < 0) {
      throw new TutrexError(`budget limit must be a non-negative integer, got ${limit}`, "E_VALIDATION");
    }
    this.db.prepare("INSERT INTO budgets(key,limit_value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET limit_value=excluded.limit_value")
      .run(key, limit);
  }

  consumeBudget(key: string, amount = 1): { used: number; limit: number } {
    // A negative or fractional amount must never become a refund or a
    // fractional charge against a shared project budget.
    if (!Number.isInteger(amount) || amount <= 0) {
      throw new TutrexError(`budget amount must be a positive integer, got ${amount}`, "E_VALIDATION");
    }
    return this.transaction(() => {
      // Single conditional UPDATE: concurrent sessions/processes cannot
      // collectively overspend even under interleaved execution.
      const info = this.db.prepare(
        "UPDATE budgets SET used_value=used_value+? WHERE key=? AND used_value+?<=limit_value",
      ).run(amount, key, amount);
      const row = this.db.prepare("SELECT limit_value,used_value FROM budgets WHERE key = ?").get(key) as { limit_value: number; used_value: number } | undefined;
      if (!row) throw new TutrexError(`no budget configured for "${key}"`, "E_VALIDATION");
      if (Number(info.changes) === 0) {
        throw new TutrexError(`budget "${key}" exceeded: ${row.used_value + amount} > ${row.limit_value}`, "E_BUDGET", EXIT.CONFLICT);
      }
      return { used: row.used_value, limit: row.limit_value };
    });
  }

  getBudgets(): Array<{ key: string; limit: number; used: number }> {
    const rows = this.db.prepare("SELECT key,limit_value,used_value FROM budgets ORDER BY key").all() as Array<{ key: string; limit_value: number; used_value: number }>;
    return rows.map((r) => ({ key: r.key, limit: r.limit_value, used: r.used_value }));
  }

  setStopped(stopped: boolean, reason?: string, sessionId?: string): void {
    this.transaction(() => {
      this.setMeta("stopped", stopped ? "1" : "0");
      this.setMeta("stop_reason", reason ?? "");
      this.recordEventTx(stopped ? "TaskBlocked" : "CheckpointCreated", { stop: stopped, reason: reason ? redactSecrets(reason) : undefined }, { sessionId });
    });
  }

  isStopped(): boolean { return this.getMeta("stopped") === "1"; }

  // ---- findings ---------------------------------------------------------------
  upsertFinding(finding: Record<string, unknown>): void {
    const id = String(finding.id ?? finding.findingId);
    const now = new Date().toISOString();
    const created = (this.db.prepare("SELECT created_at FROM findings WHERE finding_id = ?").get(id) as { created_at: string } | undefined)?.created_at ?? now;
    this.db.prepare(
      "INSERT INTO findings(finding_id,data,status,severity,asset,created_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(finding_id) DO UPDATE SET data=excluded.data,status=excluded.status,severity=excluded.severity,asset=excluded.asset,updated_at=excluded.updated_at",
    ).run(id, JSON.stringify(redactValue(finding)), String(finding.status ?? "observed"), optStr(finding.severity), optStr(finding.affectedAsset), created, now);
  }

  listFindings(): Array<Record<string, unknown>> {
    const rows = this.db.prepare("SELECT data FROM findings ORDER BY created_at").all() as Array<{ data: string }>;
    return rows.map((r) => parseJson(r.data, {}));
  }

  getFinding(id: string): Record<string, unknown> | null {
    const row = this.db.prepare("SELECT data FROM findings WHERE finding_id = ?").get(id) as { data: string } | undefined;
    return row ? parseJson<Record<string, unknown>>(row.data, {}) : null;
  }

  // ---- finding links (graph edges) -------------------------------------------
  upsertLink(link: Record<string, unknown>): void {
    const id = String(link.id);
    const now = new Date().toISOString();
    const createdRow = this.db.prepare("SELECT created_at FROM finding_links WHERE link_id = ?").get(id) as { created_at: string } | undefined;
    const created = createdRow?.created_at ?? (typeof link.createdAt === "string" ? link.createdAt : now);
    const stored = { ...link, createdAt: created, updatedAt: now };
    this.db.prepare(
      "INSERT INTO finding_links(link_id,from_finding,to_finding,link_type,status,confidence,data,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(link_id) DO UPDATE SET from_finding=excluded.from_finding,to_finding=excluded.to_finding,link_type=excluded.link_type,status=excluded.status,confidence=excluded.confidence,data=excluded.data,updated_at=excluded.updated_at",
    ).run(id, String(link.fromFindingId ?? ""), String(link.toFindingId ?? ""), String(link.type ?? "related-to"),
      String(link.status ?? "suggested"), typeof link.confidence === "number" ? link.confidence : null,
      JSON.stringify(redactValue(stored)), created, now);
  }

  getLink(id: string): Record<string, unknown> | null {
    const row = this.db.prepare("SELECT data FROM finding_links WHERE link_id = ?").get(id) as { data: string } | undefined;
    return row ? parseJson<Record<string, unknown>>(row.data, {}) : null;
  }

  listLinks(opts: { findingId?: string; status?: string } = {}): Array<Record<string, unknown>> {
    let rows: Array<{ data: string }>;
    if (opts.findingId) {
      rows = this.db.prepare("SELECT data FROM finding_links WHERE from_finding = ? OR to_finding = ? ORDER BY created_at").all(opts.findingId, opts.findingId) as Array<{ data: string }>;
    } else if (opts.status) {
      rows = this.db.prepare("SELECT data FROM finding_links WHERE status = ? ORDER BY created_at").all(opts.status) as Array<{ data: string }>;
    } else {
      rows = this.db.prepare("SELECT data FROM finding_links ORDER BY created_at").all() as Array<{ data: string }>;
    }
    const out = rows.map((r) => parseJson<Record<string, unknown>>(r.data, {}));
    return opts.status && opts.findingId ? out.filter((l) => l.status === opts.status) : out;
  }

  deleteLink(id: string): boolean {
    const info = this.db.prepare("DELETE FROM finding_links WHERE link_id = ?").run(id);
    return Number(info.changes) > 0;
  }

  // ---- snapshot / export --------------------------------------------------------
  buildSnapshot(extra: {
    project: Record<string, unknown>;
    scope: ScopeConfig | null;
    nextActions?: Record<string, unknown>;
  }): Record<string, unknown> {
    const sessions = this.listSessions();
    const tasks = this.listTasks();
    const findings = this.listFindings();
    const findingLinks = this.listLinks();
    const documents: Record<string, unknown> = {};
    for (const kind of ["methodology", "applicationMap", "hypotheses", "coverage", "knowledge", "learning", "tools", "output", "outputKnowledge", "outputGlossary", "findingChains"]) {
      const doc = this.getDoc(kind);
      if (doc !== null) documents[kind] = doc;
    }
    const snapWithoutChecksum: Record<string, unknown> = {
      schemaVersion: 1,
      projectId: extra.project.projectId ?? this.getMeta("project_id") ?? "unknown",
      exportedAt: nowIso(),
      lastEventSeq: this.lastEventSeq(),
      chainHead: (this.db.prepare("SELECT hash FROM events ORDER BY seq DESC LIMIT 1").get() as { hash: string } | undefined)?.hash ?? "GENESIS",
      project: extra.project,
      scope: extra.scope ? scopeSnapshot(extra.scope) : (this.getDoc("scope") ?? null),
      scopeHash: this.getMeta("scope_hash"),
      authorizationStatus: extra.scope?.authorization.status ?? null,
      phase: (documents.methodology as { phase?: string } | undefined)?.phase ?? this.getMeta("phase") ?? "setup",
      stopped: this.isStopped(),
      stopReason: this.getMeta("stop_reason") ?? "",
      budgets: this.getBudgets(),
      sessions: sessions.map(serializeSession),
      tasks: tasks.map(serializeTask),
      locks: this.listLocks(),
      openConflicts: this.listConflicts("open"),
      findings,
      findingLinks,
      documents,
      nextActions: extra.nextActions ?? null,
      learningMode: (documents.learning as { project?: { enabled?: boolean } } | undefined)?.project?.enabled ?? false,
      lastCheckpointAt: this.getMeta("last_checkpoint_at"),
    };
    const checksum = sha256(JSON.stringify(snapWithoutChecksum));
    return { ...snapWithoutChecksum, checksum };
  }

  /** Export snapshot + journal + status files atomically. Returns snapshot. */
  exportSnapshot(extra: { project: Record<string, unknown>; scope: ScopeConfig | null; nextActions?: Record<string, unknown>; statusMarkdown?: string; nextMarkdown?: string }): Record<string, unknown> {
    const dir = tutrexDir(this.projectDir);
    const snapshot = this.buildSnapshot(extra);
    writeJsonFile(path.join(dir, "state", "project-state.json"), snapshot);
    // JSONL exports derived from the DB (never written directly by sessions).
    const events = this.listEvents(0, 1000000);
    const execLines: string[] = [];
    const coordLines: string[] = [];
    for (const e of events) {
      const line = JSON.stringify({ seq: e.seq, eventId: e.event_id, type: e.type, sessionId: e.session_id, taskId: e.task_id, ts: e.created_at, hash: e.hash, prevHash: e.prev_hash, payload: parseJson(e.payload, {}) });
      if (COORD_TYPES.has(e.type)) coordLines.push(line); else execLines.push(line);
    }
    atomicWriteFile(path.join(dir, "journal", "execution-log.jsonl"), execLines.length ? execLines.join("\n") + "\n" : "");
    atomicWriteFile(path.join(dir, "journal", "coordination-log.jsonl"), coordLines.length ? coordLines.join("\n") + "\n" : "");
    if (extra.statusMarkdown !== undefined) {
      atomicWriteFile(path.join(dir, "state", "CURRENT_STATUS.md"), extra.statusMarkdown);
    }
    if (extra.nextMarkdown !== undefined) {
      atomicWriteFile(path.join(dir, "state", "NEXT_ACTIONS.md"), extra.nextMarkdown);
    }
    return snapshot;
  }

  checkpoint(note: string, exportArgs: Parameters<Store["exportSnapshot"]>[0]): { snapshot: Record<string, unknown>; backupPath: string } {
    const ts = new Date().toISOString().replace(/[:.]/g, "-");
    this.recordEvent("CheckpointCreated", { note: redactSecrets(note) });
    this.setMeta("last_checkpoint_at", nowIso());
    const snapshot = this.exportSnapshot(exportArgs);
    const dir = path.join(tutrexDir(this.projectDir), "checkpoints");
    fs.mkdirSync(dir, { recursive: true });
    const backupPath = path.join(dir, `coordination-${ts}.db`);
    const escaped = backupPath.replace(/'/g, "''");
    this.db.exec(`VACUUM INTO '${escaped}'`);
    writeJsonFile(path.join(dir, `snapshot-${ts}.json`), snapshot);
    return { snapshot, backupPath };
  }
}

export const COORD_TYPES = new Set([
  "SessionRegistered", "SessionHeartbeat", "ResourceReserved", "ResourceReleased",
  "ConflictDetected", "ConflictResolved", "HandoffCompleted", "SessionInterrupted",
]);

function optStr(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

export function serializeSession(s: SessionRow): Record<string, unknown> {
  return {
    sessionId: s.session_id, title: s.title, agent: s.agent, role: s.role,
    taskId: s.task_id, status: s.status, assets: parseJson<string[]>(s.assets, []),
    learningMode: s.learning_mode === null ? null : s.learning_mode === 1,
    createdAt: s.created_at, lastHeartbeat: s.last_heartbeat, lastSyncAt: s.last_sync_at,
  };
}

export function serializeTask(t: TaskRow): Record<string, unknown> {
  return {
    taskId: t.task_id, objective: t.objective, sessionId: t.session_id, status: t.status,
    phase: t.phase, assets: parseJson<string[]>(t.assets, []),
    prerequisites: parseJson<string[]>(t.prerequisites, []),
    dependencies: parseJson<string[]>(t.dependencies, []),
    approvals: parseJson<string[]>(t.approvals, []),
    expectedOutputs: parseJson<string[]>(t.expected_outputs, []),
    resources: parseJson<string[]>(t.resources, []),
    conflictClass: t.conflict_class, completionCriteria: t.completion_criteria,
    learningMode: t.learning_mode === null ? null : t.learning_mode === 1,
    artifacts: parseJson<string[]>(t.artifacts, []),
    createdAt: t.created_at, updatedAt: t.updated_at,
  };
}

function scopeSnapshot(scope: ScopeConfig): Record<string, unknown> {
  return {
    project: scope.project,
    authorization: scope.authorization,
    authorized: scope.authorized,
    excluded: scope.excluded,
    pending: scope.pending,
    restrictedOperations: scope.restrictedOperations,
    limits: scope.limits,
  };
}
