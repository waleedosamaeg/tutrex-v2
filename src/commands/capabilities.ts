import { TutrexError, EXIT, nowIso } from "../errors.js";
import { sha256 } from "../atomic.js";
import { opt, has, pos, requireArg, print, confirmAction, optList, withProject, type CmdCtx } from "./common.js";
import { serviceEnvNames } from "../tools/registry.js";
import { openProject, exportProjectState, loadScopeFile } from "../state/project.js";
import { entriesWithStatus, installToolWithProject } from "./tools.js";
import { detectPlatform } from "../platform.js";
import { buildCapabilityPlan, CAPABILITY_PROFILES, type CapabilityProfile, type ReconRunLike } from "../capabilities.js";
import { redactSecrets } from "../redact.js";

interface StoredPlan {
  planId: string;
  createdAt: string;
  profile: string;
  summary: Record<string, number>;
  items: Array<{ id: string; status: string; runnable: boolean }>;
}

export async function cmdCapabilitiesPlan(ctx: CmdCtx): Promise<void> {
  const profileRaw = (opt(ctx, "profile") ?? pos(ctx, 0) ?? "recon-passive").toLowerCase();
  if (!CAPABILITY_PROFILES.includes(profileRaw as CapabilityProfile)) {
    throw new TutrexError(`--profile must be one of ${CAPABILITY_PROFILES.join("|")}`, "E_USAGE", EXIT.USAGE);
  }
  const profile = profileRaw as CapabilityProfile;
  const dryRun = has(ctx, "dry-run");
  const apply = has(ctx, "apply");
  const p = openProject(process.cwd());
  try {
    const entries = entriesWithStatus(p);
    const runsDoc = p.store.getDoc<{ runs?: ReconRunLike[] }>("recon-runs") ?? { runs: [] };
    let authorizedAssets: string[] = [];
    try { authorizedAssets = loadScopeFile(p.projectDir).scope.authorized.map((r) => r.normalized); } catch { authorizedAssets = []; }
    const optedIn = entries
      .filter((e) => e.kind === "external-service" && (e.auth?.type === "api-key" || e.auth?.type === "account"))
      .filter((e) => p.store.latestApprovalDecision("service.optin", e.id)?.status === "granted")
      .map((e) => e.id);
    const platform = detectPlatform({ checkOpenCode: false });
    const plan = buildCapabilityPlan({
      entries,
      budgets: p.store.getBudgets(),
      optedIn,
      reconRuns: runsDoc.runs ?? [],
      authorizedAssets,
      assets: optList(ctx, "asset"),
      profile,
      platformOs: platform.os,
      primaryPackageManager: platform.primaryPackageManager,
      exclude: optList(ctx, "exclude"),
      only: optList(ctx, "only"),
      authorizationStatus: p.scope.authorization.status,
    });

    const applyResults: Array<{ id: string; outcome: string; detail?: string }> = [];
    if (apply) {
      const installable = plan.items.filter((i) => i.installableMethodId && (i.status === "missing" || i.status === "degraded"));
      if (installable.length === 0) {
        console.log("Nothing installable in this plan (missing items are guidance-only, opted-in-gated, or already present).");
      } else {
        const approved = has(ctx, "approve") || has(ctx, "yes")
          ? true
          : await confirmAction(ctx, `Install/update ${installable.length} missing capabilit${installable.length === 1 ? "y" : "ies"} (${installable.map((i) => i.id).join(", ")}) shown in the plan?`);
        if (!approved) {
          if (!dryRun) {
            p.store.recordEvent("CapabilityPlanDeclined", { profile, ids: installable.map((i) => i.id) }, { sessionId: opt(ctx, "session") ?? undefined, taskId: opt(ctx, "task") ?? undefined });
          }
          console.log("Batch install declined; nothing was installed. The plan above remains valid — run individual `tutrex tools install <id>` steps or re-run with --apply --approve.");
          process.exitCode = EXIT.APPROVAL_REQUIRED;
          return;
        }
        for (const item of installable) {
          try {
            await installToolWithProject(p, {
              id: item.id,
              mode: item.status === "degraded" ? "update" : "install",
              methodId: item.installableMethodId,
              preapproved: true,
              session: opt(ctx, "session"),
              task: opt(ctx, "task"),
              force: item.status === "degraded",
            });
            applyResults.push({ id: item.id, outcome: "installed" });
          } catch (e) {
            applyResults.push({ id: item.id, outcome: "failed", detail: redactSecrets((e as Error)?.message ?? String(e)) });
          }
        }
      }
    }

    const planId = `plan_${sha256(`${nowIso()}\n${profile}\n${plan.items.map((i) => `${i.id}:${i.status}`).join(",")}`).slice(0, 12)}`;
    if (!dryRun) {
      const plansDoc = p.store.getDoc<{ plans?: StoredPlan[] }>("capability-plans") ?? { plans: [] };
      const plans = plansDoc.plans ?? [];
      plans.push({
        planId, createdAt: plan.generatedAt, profile, summary: plan.summary,
        items: plan.items.map((i) => ({ id: i.id, status: i.status, runnable: i.runnable })),
      });
      p.store.putDoc("capability-plans", { plans });
      p.store.recordEvent("CapabilityPlanRecorded", { planId, profile, summary: plan.summary, applied: applyResults.length, dryRun: false }, { sessionId: opt(ctx, "session") ?? undefined, taskId: opt(ctx, "task") ?? undefined });
      exportProjectState(p);
    }

    if (ctx.json) {
      print(ctx, "", { ...plan, planId, dryRun, applyResults });
      return;
    }
    console.log(`Capability plan ${planId} (${profile}${dryRun ? ", dry-run: nothing recorded, consumed, installed, or queried" : ", recorded"})`);
    for (const w of plan.warnings) console.log(`warning: ${w}`);
    console.log(`Assets considered: ${plan.assets.length ? plan.assets.join(", ") : "(none — pass --asset <ref>)"}`);
    for (const i of plan.items) {
      const bits = [
        `${i.id} [${i.status}${i.runnable ? ", runnable" : ""}] (${i.kind}/${i.mode}, egress ${i.egressLevel})`,
        `question=${i.question}`,
        i.health ? `health=${i.health}${i.location ? `@${i.location}` : ""}` : "health=unknown (never checked)",
        i.estimatedUnits !== null ? `estimate=${i.estimatedUnits} ${i.unit}` : `estimate=unknown (${i.unit})`,
      ];
      if (i.budgetKey) bits.push(`budget ${i.budgetKey}: ${i.budgetConfigured ? `${i.budgetRemaining} left` : "UNSET (tutrex sessions budget set " + i.budgetKey + " <limit>)"}`);
      if (i.envName) bits.push(`env=${i.envName}${i.optedIn ? " (opted-in)" : ""}`);
      if (i.parserId) bits.push(`parser=${i.parserId}`);
      console.log(`- ${bits.join(" | ")}\n  why: ${i.why}`);
      for (const n of i.notes) console.log(`  note: ${n}`);
      if (i.installCommand) console.log(`  install: ${i.installCommand}`);
      if (i.ingestCommand) console.log(`  ingest:  ${i.ingestCommand}`);
    }
    console.log(`Summary: ${JSON.stringify(plan.summary)}`);
    if (applyResults.length) console.log(`Apply results: ${JSON.stringify(applyResults)}`);
    console.log("Next: run ready items (provider/active items still need their own scope/budget checks at execution), deselect with --exclude <id>, or re-run with --apply --approve to batch-install the missing pieces shown above.");
  } finally {
    p.store.close();
  }
}

async function serviceOptInOut(ctx: CmdCtx, mode: "optin" | "optout"): Promise<void> {
  const id = requireArg(ctx, 0, "service id");
  const p = openProject(process.cwd());
  try {
    const entry = entriesWithStatus(p).find((e) => e.id === id);
    if (!entry) throw new TutrexError(`unknown capability "${id}". See \`tutrex tools list --kind external-service\`.`, "E_NOT_FOUND");
    if (entry.kind !== "external-service") throw new TutrexError(`"${id}" is not an external-service capability (kind: ${entry.kind}); opt-in applies to services only.`, "E_VALIDATION");
    if (mode === "optin") {
      console.log(`Opt-in for "${id}":`);
      console.log(`- auth: ${entry.auth?.type ?? "none"}${entry.auth?.env ? ` via env var ${entry.auth.env} (value never recorded by TUTREX)` : ""}`);
      console.log(`- egress: ${entry.egressLevel ?? "query-metadata"}${entry.egressNote ? ` — ${entry.egressNote}` : ""} (submit-content always needs separate approval)`);
      console.log(`- metering: budget key service:${id}:queries (set with: tutrex sessions budget set service:${id}:queries <limit>)`);
      const approved = has(ctx, "approve") || has(ctx, "yes") ? true : await confirmAction(ctx, `Record opt-in for service "${id}" in THIS project?`);
      const approvalId = p.store.createApproval({ action: "service.optin", resource: id, sessionId: opt(ctx, "session") ?? undefined, taskId: opt(ctx, "task") ?? undefined });
      p.store.decideApproval(approvalId, approved ? "granted" : "denied", "user");
      p.store.recordEvent("ServiceOptInRecorded", { service: id, granted: approved, envName: entry.auth?.env ?? null, egressLevel: entry.egressLevel ?? null }, { sessionId: opt(ctx, "session") ?? undefined, taskId: opt(ctx, "task") ?? undefined });
      exportProjectState(p);
      if (!approved) {
        process.exitCode = EXIT.APPROVAL_REQUIRED;
        throw new TutrexError(`opt-in for "${id}" declined (recorded). The service stays disabled for this project.`, "E_APPROVAL_REQUIRED", EXIT.APPROVAL_REQUIRED);
      }
      console.log(`Opt-in recorded for "${id}" in this project. The env var itself is never stored by TUTREX; queries still run only inside approved tasks with budgets.`);
    } else {
      const approvalId = p.store.createApproval({ action: "service.optin", resource: id, sessionId: opt(ctx, "session") ?? undefined, taskId: opt(ctx, "task") ?? undefined });
      p.store.decideApproval(approvalId, "denied", "user");
      p.store.recordEvent("ServiceOptOutRecorded", { service: id, envName: entry.auth?.env ?? null }, { sessionId: opt(ctx, "session") ?? undefined, taskId: opt(ctx, "task") ?? undefined });
      exportProjectState(p);
      console.log(`Opt-out recorded for "${id}": planners will treat it as not opted-in from now on (previous opt-in history remains in the journal).`);
    }
  } finally {
    p.store.close();
  }
}

export function cmdCapabilitiesStatus(ctx: CmdCtx): void {
  withProject((p) => {
    const entries = entriesWithStatus(p);
    const budgets = new Map(p.store.getBudgets().map((b) => [b.key, b]));
    const services = entries.filter((e) => e.kind === "external-service").map((e) => {
      const envNames = serviceEnvNames(e);
      const envPresent = envNames.length === 0 || envNames.every((n) => typeof process.env[n] === "string" && (process.env[n] as string).length > 0);
      const latest = p.store.latestApprovalDecision("service.optin", e.id);
      const budgetKey = `service:${e.id}:queries`;
      const budget = budgets.get(budgetKey);
      return {
        id: e.id, kind: e.kind, mode: e.mode, egressLevel: e.egressLevel,
        authType: e.auth?.type ?? "none", envNames, envPresent,
        state: e.status.state, health: e.status.health, location: e.status.location,
        optedIn: latest?.status === "granted", optInDecision: latest?.status ?? null,
        budgetKey, budgetConfigured: !!budget,
        budgetUsed: budget?.used, budgetLimit: budget?.limit,
        budgetRemaining: budget ? budget.limit - budget.used : null,
        parserId: e.parserId,
      };
    });
    const datasets = entries.filter((e) => e.kind === "dataset").map((e) => ({ id: e.id, state: e.status.state, health: e.status.health, path: e.status.path }));
    const harnessCapabilities = entries.filter((e) => e.kind === "harness-capability").map((e) => ({ id: e.id, state: e.status.state, note: "self-reported by the running Agent" }));
    const data = { generatedAt: nowIso(), services, datasets, harnessCapabilities };
    if (ctx.json) { print(ctx, "", data); return; }
    console.log("External services (env presence + recorded opt-in + metering budget; key VALUES are never shown):");
    for (const s of services) {
      console.log(`- ${s.id}: env ${s.envNames.length ? s.envNames.map((n) => `${n}=${s.envPresent ? "set" : "unset"}`).join(", ") : "not required"} | opt-in=${s.optInDecision ?? "none"} | budget ${s.budgetKey}=${s.budgetConfigured ? `${s.budgetRemaining} left (${s.budgetUsed}/${s.budgetLimit})` : "UNSET"}`);
    }
    console.log("Datasets:");
    for (const d of datasets) console.log(`- ${d.id}: ${d.state}${d.health ? ` (${d.health})` : ""}${d.path ? ` at ${d.path}` : ""}`);
    console.log("Harness capabilities (self-reported by the running Agent):");
    for (const h of harnessCapabilities) console.log(`- ${h.id}: ${h.state}`);
  }, { exportAfter: false });
}

export async function cmdCapabilitiesOptin(ctx: CmdCtx): Promise<void> { return serviceOptInOut(ctx, "optin"); }
export async function cmdCapabilitiesOptout(ctx: CmdCtx): Promise<void> { return serviceOptInOut(ctx, "optout"); }
