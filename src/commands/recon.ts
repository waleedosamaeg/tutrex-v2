import * as fs from "node:fs";
import * as path from "node:path";
import { TutrexError, EXIT, nowIso } from "../errors.js";
import { withProject, opt, has, print, type CmdCtx } from "./common.js";
import { loadScopeFile } from "../state/project.js";
import { loadProjectTools } from "../tools/registry.js";
import { atomicWriteFile, sha256 } from "../atomic.js";
import { tutrexDir } from "../paths.js";
import { redactSecrets } from "../redact.js";
import {
  parseReconOutput, classifyObservation, normalizeSourceId, defaultQuestionForSource,
  ttlDaysForQuestion, type ClassifiedObservation,
} from "../recon.js";

interface ReconRunRecord {
  runId: string;
  source: string;
  question: string;
  query: string;
  queryHash: string;
  asset?: string;
  status: "completed" | "unparsed";
  format: string;
  completedAt: string;
  ttlDays: number;
  rawRef: string;
  rawSha256: string;
  counts: Record<string, number>;
  total: number;
  session?: string;
  task?: string;
  notes?: string[];
  /** Metered units recorded against service:<source>:queries (Phase C). */
  unitsSpent?: number;
  /** True when this exact output (same source+query+file bytes) was already charged once; no second charge was made. */
  duplicateNoCharge?: boolean;
  budgetKey?: string;
  budgetRemainingAfter?: number;
  /** How the output was obtained (curl|shodan-cli|browser|file|...), provenance only. */
  via?: string;
}

interface StoredObservation {
  value: string;
  kind: string;
  hostKey?: string;
  classification: string;
  confidenceHint: string;
  sources: string[];
  firstSeenAt: string;
  lastSeenAt: string;
  firstRunId: string;
  meta?: Record<string, string | number>;
}

export function cmdReconIngest(ctx: CmdCtx): void {
  const sourceRaw = opt(ctx, "source");
  if (!sourceRaw) throw new TutrexError("missing --source <id> (e.g. subfinder|httpx|ffuf|crtsh|wayback-cdx|shodan). See `tutrex tools list --kind executable`.", "E_USAGE", EXIT.USAGE);
  const file = opt(ctx, "file");
  if (!file) throw new TutrexError("missing --file <path> (raw tool output to ingest; nothing is executed by ingest).", "E_USAGE", EXIT.USAGE);
  const source = normalizeSourceId(sourceRaw);
  const question = opt(ctx, "question") ?? defaultQuestionForSource(source);
  const query = opt(ctx, "query") ?? opt(ctx, "asset") ?? "";
  if (!query) throw new TutrexError("missing --query <q> or --asset <ref>: the run registry keys freshness on question+source+query.", "E_USAGE", EXIT.USAGE);
  const asset = opt(ctx, "asset");
  const ttlRaw = opt(ctx, "ttl-days");
  const ttlDays = ttlRaw !== undefined ? Number(ttlRaw) : ttlDaysForQuestion(question);
  if (!Number.isFinite(ttlDays) || ttlDays < 0) throw new TutrexError("--ttl-days must be a non-negative number", "E_USAGE", EXIT.USAGE);
  const force = has(ctx, "force");
  const unitsRaw = opt(ctx, "units");
  const units = unitsRaw !== undefined ? Number(unitsRaw) : 0;
  if (!Number.isInteger(units) || units < 0) throw new TutrexError("--units must be a non-negative integer (metered provider units this output cost)", "E_USAGE", EXIT.USAGE);
  const via = opt(ctx, "via");
  if (via !== undefined && !/^[a-z0-9][a-z0-9-]{0,31}$/i.test(via)) throw new TutrexError("--via must be a short provenance label like curl|shodan-cli|browser|file", "E_USAGE", EXIT.USAGE);

  const text = file === "-"
    ? fs.readFileSync(0, "utf8")
    : fs.readFileSync(path.isAbsolute(file) ? file : path.join(process.cwd(), file), "utf8");
  const rawSha256 = sha256(text);
  const queryHash = sha256(`${source}\n${question}\n${query.trim().toLowerCase()}`);

  withProject((p) => {
    const runsDoc = p.store.getDoc<{ runs?: ReconRunRecord[] }>("recon-runs") ?? { runs: [] };
    const runs = runsDoc.runs ?? [];
    const obsDoc = p.store.getDoc<{ observations?: StoredObservation[] }>("recon-observations") ?? { observations: [] };
    const stored = obsDoc.observations ?? [];

    if (!force && ttlDays > 0) {
      const fresh = runs.find((r) => r.status === "completed" && r.source === source && r.question === question && r.queryHash === queryHash
        && (Date.now() - Date.parse(r.completedAt)) < ttlDays * 86400000);
      if (fresh) {
        const data = { skipped: true, reason: `fresh completed run ${fresh.runId} (${fresh.completedAt}, TTL ${ttlDays}d) for ${source}/${question}; use --force to re-ingest`, runId: fresh.runId, source, question, counts: fresh.counts, total: fresh.total };
        p.store.recordEvent("ReconIngestSkipped", { source, question, runId: fresh.runId, queryHash: queryHash.slice(0, 12) }, { sessionId: opt(ctx, "session") ?? undefined, taskId: opt(ctx, "task") ?? undefined });
        if (ctx.json) print(ctx, "", data);
        else console.log(`Skipped: ${data.reason}\nPrevious counts: ${JSON.stringify(fresh.counts)} (total ${fresh.total}). Re-run with --force only if the underlying output changed.`);
        return;
      }
    }

    const parsed = parseReconOutput(source, text);
    let scopeKnown = new Set<string>();
    try {
      const { scope } = loadScopeFile(p.projectDir);
      for (const r of [...scope.authorized, ...scope.pending]) {
        scopeKnown.add(r.normalized.toLowerCase());
        scopeKnown.add(r.target.toLowerCase());
      }
    } catch { /* scope file unreadable: known-set from observations only, noted in output */ }
    const knownKeys = new Set<string>([...scopeKnown, ...stored.map((o) => o.value.toLowerCase()), ...stored.map((o) => (o.hostKey ?? "").toLowerCase()).filter(Boolean)]);

    const seenInFile = new Set<string>();
    const classified: ClassifiedObservation[] = [];
    for (const obs of parsed.observations) {
      const key = `${obs.kind}:${obs.value.toLowerCase()}`;
      if (seenInFile.has(key)) continue;
      seenInFile.add(key);
      classified.push(classifyObservation(obs, knownKeys, source));
    }

    const now = nowIso();
    const runId = `run_${sha256(`${rawSha256}\n${now}\n${source}\n${queryHash}`).slice(0, 16)}`;
    const counts: Record<string, number> = {};
    const byValue = new Map(stored.map((o) => [`${o.kind}:${o.value.toLowerCase()}`, o]));
    for (const c of classified) {
      counts[c.classification] = (counts[c.classification] ?? 0) + 1;
      const key = `${c.kind}:${c.value.toLowerCase()}`;
      const existing = byValue.get(key);
      if (existing) {
        existing.classification = c.classification;
        existing.confidenceHint = c.confidenceHint;
        existing.lastSeenAt = now;
        if (!existing.sources.includes(source)) existing.sources.push(source);
        // Corroboration (11.9): >=2 distinct source ids = independent
        // mechanisms agreeing; upgrade the hint (still never "verified"
        // from passive data alone). Wildcard artefacts stay low.
        if (new Set(existing.sources).size >= 2 && c.classification !== "wildcard-artefact") {
          existing.confidenceHint = "medium";
        }
        if (c.meta) existing.meta = c.meta;
      } else {
        const rec: StoredObservation = {
          value: c.value, kind: c.kind, hostKey: c.hostKey,
          classification: c.classification, confidenceHint: c.confidenceHint,
          sources: [source], firstSeenAt: now, lastSeenAt: now, firstRunId: runId,
          ...(c.meta ? { meta: c.meta } : {}),
        };
        stored.push(rec);
        byValue.set(key, rec);
      }
    }
    if (parsed.unparsed) counts.unparsed = 1;

    // Phase C metering: --units records what this externally-obtained
    // output cost against service:<source>:queries. Gated on the recorded
    // opt-in; an exhausted/unset budget stops the ingest before anything
    // is persisted (raise the budget, then re-ingest the same file).
    let unitsSpent: number | undefined;
    let budgetKey: string | undefined;
    let budgetRemainingAfter: number | undefined;
    let duplicateNoCharge = false;
    if (units > 0) {
      const entry = loadProjectTools(p.projectDir).entries.find((e) => e.id === source);
      if (!entry || entry.kind !== "external-service") {
        throw new TutrexError(`--units applies to external-service sources only; "${source}" is ${entry ? entry.kind : "unknown"}. Use --units 0 for locally-produced output.`, "E_USAGE", EXIT.USAGE);
      }
      if ((entry.auth?.type === "api-key" || entry.auth?.type === "account") && p.store.latestApprovalDecision("service.optin", source)?.status !== "granted") {
        throw new TutrexError(`service "${source}" has no recorded opt-in in this project; run \`tutrex capabilities optin ${source}\` first (env presence alone never enables it). Nothing was consumed or ingested.`, "E_APPROVAL_REQUIRED", EXIT.APPROVAL_REQUIRED);
      }
      budgetKey = `service:${source}:queries`;
      // Charging is idempotent per exact output: re-ingesting the same file
      // bytes for the same source+query (e.g. --force after a TTL skip) must
      // not charge the shared budget a second time for one provider result.
      const alreadyCharged = runs.find((r) => r.source === source && r.queryHash === queryHash && r.rawSha256 === rawSha256 && (r.unitsSpent ?? 0) > 0);
      if (alreadyCharged) {
        duplicateNoCharge = true;
      }
      try {
        if (!alreadyCharged) {
          const consumed = p.store.consumeBudget(budgetKey, units);
          unitsSpent = units;
          budgetRemainingAfter = consumed.limit - consumed.used;
        }
      } catch (e) {
        if ((e as { code?: string }).code === "E_VALIDATION") {
          throw new TutrexError(`no budget configured for "${budgetKey}"; set one first (tutrex sessions budget set ${budgetKey} <limit>) or ingest with --units 0 if this output cost no metered units. Nothing was consumed or ingested.`, "E_USAGE", EXIT.USAGE);
        }
        throw e;
      }
    }

    // Redacted copy kept as raw evidence under the project's evidence dir
    // (git-ignored in generated workspaces); the full-precision hash above
    // is computed over the original output.
    const rawRel = path.join("evidence", "raw", "recon", `${runId}.txt`);
    const rawAbs = path.join(tutrexDir(p.projectDir), rawRel);
    fs.mkdirSync(path.dirname(rawAbs), { recursive: true });
    atomicWriteFile(rawAbs, redactSecrets(text));
    const rawRef = `.tutrex/${rawRel.split(path.sep).join("/")}`;

    const run: ReconRunRecord = {
      runId, source, question, query, queryHash, asset,
      status: parsed.unparsed ? "unparsed" : "completed",
      format: parsed.format, completedAt: now, ttlDays,
      rawRef, rawSha256, counts, total: classified.length,
      session: opt(ctx, "session"), task: opt(ctx, "task"),
      notes: parsed.notes.length ? parsed.notes : undefined,
      ...(unitsSpent !== undefined ? { unitsSpent, budgetKey, budgetRemainingAfter } : {}),
      ...(duplicateNoCharge ? { duplicateNoCharge } : {}),
      ...(via ? { via } : {}),
    };
    runs.push(run);
    p.store.putDoc("recon-runs", { runs });
    p.store.putDoc("recon-observations", { observations: stored });
    p.store.recordEvent(parsed.unparsed ? "ReconIngestUnparsed" : "ReconIngested", {
      runId, source, question, queryHash: queryHash.slice(0, 12), format: parsed.format, counts, total: classified.length, rawRef,
      ...(unitsSpent !== undefined ? { unitsSpent, budgetKey, budgetRemainingAfter } : {}),
      ...(duplicateNoCharge ? { duplicateNoCharge } : {}),
      ...(via ? { via } : {}),
    }, { sessionId: opt(ctx, "session") ?? undefined, taskId: opt(ctx, "task") ?? undefined });

    const candidates = classified.filter((c) => c.classification === "candidate-new").map((c) => c.value);
    const data = {
      skipped: false, runId, source, question, query, status: run.status, format: parsed.format,
      total: classified.length, counts, candidates,
      rawRef, rawSha256, ttlDays,
      ...(unitsSpent !== undefined ? { unitsSpent, budgetKey, budgetRemainingAfter } : {}),
      ...(duplicateNoCharge ? { duplicateNoCharge } : {}),
      ...(via ? { via } : {}),
      next: parsed.unparsed
        ? "Output was stored unparsed (no parser matched); nothing was asserted. Inspect the raw ref or fix the format/source."
        : "Review candidates: promote with `tutrex scope add pending <target>` and record map facts with `tutrex appmap add` (unverified until direct evidence).",
    };
    if (ctx.json) print(ctx, "", data);
    else {
      console.log(`Ingested ${source} output (${parsed.format}): ${classified.length} unique observation(s)`);
      for (const [k, v] of Object.entries(counts)) console.log(`- ${k}: ${v}`);
      if (candidates.length) console.log(`New candidates: ${candidates.join(", ")}`);
      console.log(`Run ${runId} recorded (question=${question}, TTL ${ttlDays}d). Raw (redacted) evidence: ${rawRef}`);
      if (duplicateNoCharge) console.log("Note: this exact output was already charged once; no additional budget units were consumed.");
      if (parsed.unparsed) console.log("WARNING: output stored unparsed — no parser matched; nothing was asserted as fact.");
      for (const n of parsed.notes) console.log(`note: ${n}`);
      console.log(data.next);
    }
  });
}

function filteredRuns(ctx: CmdCtx, runs: ReconRunRecord[]): ReconRunRecord[] {
  const q = opt(ctx, "question")?.toLowerCase();
  const s = opt(ctx, "source")?.toLowerCase();
  return runs.filter((r) => (!q || r.question === q) && (!s || r.source === normalizeSourceId(s)));
}

export function cmdReconRuns(ctx: CmdCtx): void {
  withProject((p) => {
    const runsDoc = p.store.getDoc<{ runs?: ReconRunRecord[] }>("recon-runs") ?? { runs: [] };
    const runs = filteredRuns(ctx, [...(runsDoc.runs ?? [])].reverse());
    if (ctx.json) { print(ctx, "", runs); return; }
    if (!runs.length) { console.log("No recon runs recorded. Ingest tool output with `tutrex recon ingest --source <id> --file <path> --query <q>`."); return; }
    for (const r of runs) {
      console.log(`- ${r.runId} [${r.status}] ${r.source} question=${r.question} query=${JSON.stringify(r.query)} at ${r.completedAt} total=${r.total} counts=${JSON.stringify(r.counts)} raw=${r.rawRef}`);
    }
  }, { exportAfter: false });
}

export function cmdReconObservations(ctx: CmdCtx): void {
  const cls = opt(ctx, "class")?.toLowerCase();
  const src = opt(ctx, "source")?.toLowerCase();
  withProject((p) => {
    const obsDoc = p.store.getDoc<{ observations?: StoredObservation[] }>("recon-observations") ?? { observations: [] };
    let obs = obsDoc.observations ?? [];
    if (cls) obs = obs.filter((o) => o.classification === cls);
    if (src) obs = obs.filter((o) => o.sources.includes(normalizeSourceId(src)));
    if (ctx.json) { print(ctx, "", obs); return; }
    if (!obs.length) { console.log("No recon observations recorded yet."); return; }
    for (const o of obs) {
      console.log(`- ${o.value} [${o.classification}, ${o.kind}, confidence ${o.confidenceHint}, sources ${o.sources.join(",")}, first ${o.firstSeenAt}]`);
    }
  }, { exportAfter: false });
}
