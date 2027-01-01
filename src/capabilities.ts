import { sha256 } from "./atomic.js";
import { ttlDaysForQuestion, normalizeSourceId } from "./recon.js";
import { chooseInstallMethod, type ToolEntry } from "./tools/registry.js";

/**
 * Deterministic capability planner (CAPABILITY_LAYER.md 11.10).
 * Pure over recorded state: no tool execution, no provider queries, no
 * budget consumption, no installs. The CLI records/prints the plan and,
 * only on explicit --apply, runs the shared install core.
 */

export type CapabilityProfile = "recon-passive" | "recon-full" | "recon-active";
export const CAPABILITY_PROFILES: CapabilityProfile[] = ["recon-passive", "recon-full", "recon-active"];

export type PlanItemStatus =
  | "ready"
  | "missing"
  | "degraded"
  | "unverified"
  | "needs-optin"
  | "needs-asset"
  | "self-report"
  | "guided-only"
  | "fresh-skip"
  | "blocked-budget"
  | "fallback-substituted"
  | "excluded"
  | "unknown-capability";

export interface CapabilityPlanItem {
  id: string;
  kind: string;
  mode: string;
  question: string;
  why: string;
  status: PlanItemStatus;
  runnable: boolean;
  health?: string;
  location?: string;
  authType?: string;
  envName?: string;
  optedIn?: boolean;
  egressLevel: string;
  estimatedUnits: number | null;
  unit: string;
  budgetKey?: string;
  budgetConfigured: boolean;
  budgetRemaining: number | null;
  parserId?: string;
  fallbackId?: string;
  installableMethodId?: string;
  installCommand?: string;
  ingestCommand?: string;
  assetsConsidered: string[];
  freshAssets: string[];
  notes: string[];
}

export interface CapabilityPlan {
  profile: CapabilityProfile;
  generatedAt: string;
  assets: string[];
  items: CapabilityPlanItem[];
  summary: Record<string, number>;
  warnings: string[];
}

interface ProfileItemDef {
  id: string;
  question: string;
  why: string;
  fallbackId?: string;
  requiresAsset?: boolean;
  estimate: (assetCount: number) => number | null;
  unit: string;
}

const svc = (id: string, question: string, why: string): ProfileItemDef => ({ id, question, why, estimate: () => 1, unit: "queries" });

const PASSIVE_DEFS: ProfileItemDef[] = [
  { id: "subfinder", question: "unknown-subdomains", why: "Passive subdomain enumeration across many public sources", fallbackId: "crtsh", estimate: () => null, unit: "tool-side source queries" },
  svc("crtsh", "cert-names", "Certificate Transparency names — corroborates/falls back for subfinder"),
  svc("wayback-cdx", "historical-urls", "Historical URL/host index for the authorized domain"),
  svc("shodan", "ports-services", "Passive indexed hosts/ports/banners (opt-in, metered)"),
  svc("censys", "ports-services", "Passive indexed hosts/certificates (opt-in, metered)"),
];

const PROFILE_DEFS: Record<CapabilityProfile, ProfileItemDef[]> = {
  "recon-passive": PASSIVE_DEFS,
  "recon-full": [
    ...PASSIVE_DEFS,
    svc("urlscan", "historical-urls", "Search historical public scans (search-only; submit barred)"),
    { id: "httpx", question: "web-tech", why: "Live status/tech/title probing of in-scope assets", requiresAsset: true, estimate: (n) => Math.max(1, n), unit: "requests (1/asset)" },
    { id: "browser-inapp", question: "js-routes", why: "Isolated-browser mapping of JS-heavy routes/network (harness self-report)", estimate: () => null, unit: "interactive session" },
  ],
  "recon-active": [
    { id: "subfinder", question: "unknown-subdomains", why: "Passive subdomain enumeration across many public sources", fallbackId: "crtsh", estimate: () => null, unit: "tool-side source queries" },
    svc("crtsh", "cert-names", "Certificate Transparency names — corroborates/falls back for subfinder"),
    { id: "httpx", question: "web-tech", why: "Live status/tech/title probing of in-scope assets", requiresAsset: true, estimate: (n) => Math.max(1, n), unit: "requests (1/asset)" },
    { id: "katana", question: "js-routes", why: "Crawl authorized assets for routes/endpoints/JS surface", requiresAsset: true, estimate: (n) => 25 * Math.max(1, n), unit: "requests (estimate, crawl-depth dependent)" },
    { id: "browser-inapp", question: "js-routes", why: "Isolated-browser mapping of SPA routes/network the crawler cannot see", estimate: () => null, unit: "interactive session" },
    { id: "seclists", question: "content-discovery", why: "Curated short wordlist subsets feeding ffuf (shared dataset)", estimate: () => null, unit: "dataset (download only if missing)" },
    { id: "ffuf", question: "content-discovery", why: "Budgeted content discovery with a curated short subset", requiresAsset: true, estimate: () => null, unit: "requests (wordlist-size dependent)" },
    { id: "nmap", question: "ports-services", why: "Direct port/service scan AFTER passive data, scope+approval+budget gated", requiresAsset: true, estimate: () => null, unit: "probe packets (scan dependent)" },
  ],
};

export interface ReconRunLike {
  source: string;
  question: string;
  queryHash: string;
  completedAt: string;
  status: string;
}

export interface CapabilityPlanInput {
  entries: ToolEntry[];
  budgets: Array<{ key: string; limit: number; used: number }>;
  optedIn: string[];
  reconRuns: ReconRunLike[];
  authorizedAssets: string[];
  assets?: string[];
  profile: CapabilityProfile;
  platformOs: string;
  primaryPackageManager: string | null;
  exclude?: string[];
  only?: string[];
  authorizationStatus?: string;
  now?: Date;
}

export function buildCapabilityPlan(input: CapabilityPlanInput): CapabilityPlan {
  const now = input.now ?? new Date();
  const assets = (input.assets && input.assets.length ? input.assets : input.authorizedAssets).map((a) => a.trim()).filter(Boolean);
  const exclude = new Set((input.exclude ?? []).map((s) => s.toLowerCase()));
  const only = input.only && input.only.length ? new Set(input.only.map((s) => s.toLowerCase())) : null;
  const optedIn = new Set(input.optedIn.map((s) => s.toLowerCase()));
  const byId = new Map(input.entries.map((e) => [e.id, e]));
  const warnings: string[] = [];
  if (input.authorizationStatus && input.authorizationStatus !== "granted") {
    warnings.push(`authorization is "${input.authorizationStatus}": this plan is a proposal only — active items need granted authorization + scope checks at execution time`);
  }

  const items: CapabilityPlanItem[] = [];
  for (const def of PROFILE_DEFS[input.profile]) {
    const entry = byId.get(def.id);
    const notes: string[] = [];
    const item: CapabilityPlanItem = {
      id: def.id,
      kind: entry?.kind ?? "unknown",
      mode: entry?.mode ?? "unknown",
      question: def.question,
      why: def.why,
      status: "missing",
      runnable: false,
      authType: entry?.auth?.type,
      envName: entry?.auth?.env,
      egressLevel: entry?.egressLevel ?? "none",
      estimatedUnits: def.estimate(assets.length),
      unit: def.unit,
      budgetConfigured: false,
      budgetRemaining: null,
      parserId: entry?.parserId,
      fallbackId: def.fallbackId,
      assetsConsidered: assets,
      freshAssets: [],
      notes,
    };
    if (!entry) {
      item.status = "unknown-capability";
      notes.push("not present in the capability catalog");
      items.push(item);
      continue;
    }
    item.kind = entry.kind ?? "executable";
    item.health = entry.status.health;
    item.location = entry.status.location;
    if (entry.auth?.type === "api-key" || entry.auth?.type === "account") item.optedIn = optedIn.has(def.id);

    // Fresh-run skip (11.2): same source+question+query inside TTL.
    const ttlMs = ttlDaysForQuestion(def.question) * 86400000;
    for (const asset of assets) {
      const hash = sha256(`${normalizeSourceId(def.id)}\n${def.question}\n${asset.trim().toLowerCase()}`);
      const fresh = input.reconRuns.some((r) => r.status === "completed" && r.source === normalizeSourceId(def.id) && r.question === def.question && r.queryHash === hash && (now.getTime() - Date.parse(r.completedAt)) < ttlMs);
      if (fresh) item.freshAssets.push(asset);
    }

    const budgetKey = item.kind === "external-service" ? `service:${def.id}:queries` : undefined;
    if (budgetKey) {
      item.budgetKey = budgetKey;
      const b = input.budgets.find((x) => x.key === budgetKey);
      item.budgetConfigured = !!b;
      item.budgetRemaining = b ? b.limit - b.used : null;
      if (!b) notes.push(`no budget configured for ${budgetKey} (set one with: tutrex sessions budget set ${budgetKey} <limit>)`);
    }

    const found = entry.status.state === "present" || entry.status.state === "installed";
    let status: PlanItemStatus;
    if (exclude.has(def.id) || (only && !only.has(def.id))) {
      status = "excluded";
      notes.push("deselected by the maintainer for this plan");
    } else if (assets.length > 0 && item.freshAssets.length === assets.length && assets.length > 0) {
      status = "fresh-skip";
      notes.push(`completed recon run(s) still fresh for ${item.freshAssets.join(", ")} (TTL ${ttlDaysForQuestion(def.question)}d); a different source may still corroborate`);
    } else if (item.kind === "harness-capability" || entry.detection.selfReport) {
      status = "self-report";
      notes.push("harness capability: runnable only if the running Agent self-reports it available this session");
    } else if (item.kind === "external-service" && (entry.auth?.type === "api-key" || entry.auth?.type === "account") && !optedIn.has(def.id)) {
      status = "needs-optin";
      notes.push(`per-service opt-in not recorded for this project (tutrex capabilities optin ${def.id}); env presence alone never enables it`);
    } else if (def.requiresAsset && assets.length === 0) {
      status = "needs-asset";
      notes.push("needs an authorized asset (pass --asset or record scope first)");
    } else if (found && entry.status.health === "degraded") {
      status = "degraded";
      notes.push(`recorded health is degraded${entry.status.lastError ? `: ${entry.status.lastError}` : ""} — fix or update before relying on it`);
    } else if (found && entry.status.health === "present-unverified" && item.kind !== "external-service") {
      // Presence is not readiness: an executable/dataset whose verification
      // has not passed is reported unverified, never "ready". External
      // services are the documented exception — env presence is their
      // verification ceiling, and opt-in + budget gates above/below apply.
      status = "unverified";
      notes.push(`present but not verified (health present-unverified) — run \`tutrex tools verify ${def.id}\` before relying on it`);
    } else if (found) {
      status = "ready";
    } else if (entry.status.state === "unknown") {
      status = "unverified";
      notes.push(`never checked (tutrex tools check ${def.id}${item.kind === "dataset" ? "" : ""})`);
    } else {
      status = "missing";
    }

    // Budget headroom for metered services (11.6): block before execution.
    if (status === "ready" && item.budgetKey && item.budgetConfigured && item.estimatedUnits !== null && item.budgetRemaining !== null && item.budgetRemaining < item.estimatedUnits) {
      status = "blocked-budget";
      notes.push(`budget ${item.budgetKey} has ${item.budgetRemaining} unit(s) left; estimated cost ${item.estimatedUnits} ${item.unit} — raise the budget or skip this item`);
    }

    if (status === "missing" || status === "degraded") {
      const method = chooseInstallMethod(entry, input.platformOs, input.primaryPackageManager);
      if (method && (method.type === "package-manager" || method.type === "git-clone")) {
        item.installableMethodId = method.id;
        item.installCommand = `tutrex tools install ${def.id} --method ${method.id}`;
      } else if (method) {
        item.installCommand = `tutrex tools install ${def.id} --method ${method.id} (guidance-only)`;
        if (status === "missing") status = "guided-only";
        notes.push("install is guidance-only for this platform; follow the official instructions, then re-check");
      }
    }
    if (entry.parserId && (status === "ready" || status === "fresh-skip")) {
      item.ingestCommand = `tutrex recon ingest --source ${entry.parserId} --file <raw-output> --query <authorized-domain-or-asset>`;
    }
    item.status = status;
    item.runnable = status === "ready";
    items.push(item);
  }

  // Fallback substitution: a non-runnable primary yields to a runnable fallback.
  for (const item of items) {
    if (!item.fallbackId) continue;
    const fallback = items.find((i) => i.id === item.fallbackId);
    if (fallback?.runnable && ["missing", "degraded", "guided-only", "unverified"].includes(item.status)) {
      item.status = "fallback-substituted";
      item.runnable = false;
      item.notes.push(`${item.id} is not usable now; ${fallback.id} covers the same question (fallback substituted)`);
    }
  }

  const summary: Record<string, number> = {};
  for (const i of items) summary[i.status] = (summary[i.status] ?? 0) + 1;
  return { profile: input.profile, generatedAt: now.toISOString(), assets, items, summary, warnings };
}
