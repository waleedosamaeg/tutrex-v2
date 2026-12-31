import { redactSecrets } from "./redact.js";
import {
  SEVERITIES, normalizeCapabilities,
  type Finding, type FindingLink,
} from "./intel.js";

/**
 * Finding-graph analysis: attack chains, keystones, precondition gaps, cycles,
 * root-cause clusters, and known attack-combination motifs.
 *
 * Honesty rules baked in:
 * - A chain is `confirmed` ONLY when every node is validated/confirmed AND
 *   every hop link is confirmed. Anything else is a `candidate` — chains never
 *   launder suspected findings into confirmed ones.
 * - Combined severity is a transparent candidate (max node severity, +1 level
 *   for >=2 confirmed enables hops ending at a validated node), stored nowhere
 *   on the findings themselves.
 * - Reachability is computed from a declared starting state (anonymous by
 *   default): each node's preconditions must be satisfied by the initial state
 *   plus grants accumulated along the path (empty preconditions always pass).
 */

export interface AttackChain {
  path: string[];
  linkIds: string[];
  status: "confirmed" | "candidate";
  confidence: number; // product of node confidences x hop confidences, 0..1
  combinedSeverityCandidate: string;
  reachable: boolean;
  hops: number;
  /** True when any node sits on a sensitive AppMap component/data category. */
  sensitive: boolean;
}

export interface Keystone {
  findingId: string;
  score: number; // sum of confidences of chains passing through + out-degree weight
  chains: number;
  outDegree: number; // confirmed+suggested enables edges leaving this finding
  suspected: boolean;
}

export interface PreconditionGap {
  findingId: string;
  missingPreconditions: string[];
}

export interface RootCauseCluster {
  rootCause: string;
  findingIds: string[];
}

export interface MotifMatch {
  name: string;
  findingIds: string[];
  rationale: string;
}

export interface GraphAnalysis {
  chains: AttackChain[];
  keystones: Keystone[];
  gaps: PreconditionGap[];
  cycles: string[][];
  clusters: RootCauseCluster[];
  motifs: MotifMatch[];
  pendingSuggestions: number;
  confirmedChains: number;
  candidateChains: number;
  sensitiveChains: number;
}

function normKey(v: unknown): string {
  return String(v ?? "").trim().toLowerCase();
}

/**
 * Sensitive-component keys derived from the Application Map: entries in
 * `dataCategories` (unless explicitly sensitivity=normal) and any entry with
 * sensitivity critical/high contribute their id/name/component references.
 * Findings match by componentId or component name.
 */
export function sensitiveComponentKeys(appMap: Record<string, unknown> | null | undefined): Set<string> {
  const keys = new Set<string>();
  if (!appMap) return keys;
  for (const [section, value] of Object.entries(appMap)) {
    if (!Array.isArray(value)) continue;
    for (const entry of value) {
      if (!entry || typeof entry !== "object") continue;
      const e = entry as Record<string, unknown>;
      const sens = normKey(e.sensitivity);
      const sensitive = sens === "critical" || sens === "high" || (section === "dataCategories" && sens !== "normal");
      if (!sensitive) continue;
      for (const field of ["id", "name", "component", "componentId"]) {
        const k = normKey(e[field]);
        if (k) keys.add(k);
      }
    }
  }
  return keys;
}

function findingIsSensitive(f: Finding, keys: Set<string>): boolean {
  if (!keys.size) return false;
  return keys.has(normKey(f.componentId)) || keys.has(normKey(f.component));
}

// ---------- Visualization export (deterministic text diagrams) ----------

function graphNodeId(id: string): string {
  return id.replace(/[^A-Za-z0-9]/g, "_") || "node";
}

function shortLabel(f: Finding): string {
  const title = redactSecrets(f.title ?? "").replace(/["\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  return `${f.id} — ${title} (${f.severity}/${f.status})`;
}

function liveGraph(findings: Finding[], links: FindingLink[]) {
  const byId = new Map(findings.map((f) => [f.id, f]));
  const live = links.filter((l) => l.status !== "rejected" && byId.has(l.fromFindingId) && byId.has(l.toFindingId));
  const involved = new Set<string>();
  for (const l of live) { involved.add(l.fromFindingId); involved.add(l.toFindingId); }
  return { byId, live, involved: findings.filter((f) => involved.has(f.id)) };
}

/**
 * Mermaid flowchart of the finding graph. Confirmed enables edges are solid,
 * suggested enables dashed, other types dotted with their type label;
 * sensitive-component nodes get a highlight class.
 */
export function graphToMermaid(
  findings: Finding[],
  links: FindingLink[],
  appMap?: Record<string, unknown> | null,
): string {
  const { live, involved } = liveGraph(findings, links);
  const sensitiveKeys = sensitiveComponentKeys(appMap ?? null);
  const lines = ["flowchart TD", "    classDef sensitive fill:#f8cecc,stroke:#b85450,stroke-width:2px;"];
  for (const f of involved) {
    lines.push(`    ${graphNodeId(f.id)}["${shortLabel(f)}"]`);
    if (findingIsSensitive(f, sensitiveKeys)) lines.push(`    class ${graphNodeId(f.id)} sensitive`);
  }
  for (const l of live) {
    const a = graphNodeId(l.fromFindingId);
    const b = graphNodeId(l.toFindingId);
    if (l.type === "enables") lines.push(l.status === "confirmed" ? `    ${a} --> ${b}` : `    ${a} -.-> ${b}`);
    else lines.push(`    ${a} -. ${l.type} .-> ${b}`);
  }
  return lines.join("\n");
}

/**
 * Graphviz DOT of the finding graph (render with `dot` or any DOT viewer).
 * Suggested links are dashed gray; sensitive-component nodes are highlighted.
 */
export function graphToDot(
  findings: Finding[],
  links: FindingLink[],
  appMap?: Record<string, unknown> | null,
): string {
  const { live, involved } = liveGraph(findings, links);
  const sensitiveKeys = sensitiveComponentKeys(appMap ?? null);
  const esc = (s: string) => s.replace(/["\r\n]+/g, " ").replace(/\s+/g, " ").trim();
  const lines = ["digraph findings {", "    rankdir=LR;", "    node [shape=box, style=rounded];"];
  for (const f of involved) {
    const sensitive = findingIsSensitive(f, sensitiveKeys);
    const label = `${esc(f.id)}\\n${esc((f.title ?? "").slice(0, 60))} (${f.severity}/${f.status})`;
    lines.push(sensitive
      ? `    "${esc(f.id)}" [label="${label}", style="filled,rounded", fillcolor="#f8cecc"];`
      : `    "${esc(f.id)}" [label="${label}"];`);
  }
  for (const l of live) {
    const attrs: string[] = [`label="${l.type}"`];
    if (l.status === "suggested") attrs.push("style=dashed", "color=gray");
    else if (l.type !== "enables") attrs.push("style=dotted");
    lines.push(`    "${esc(l.fromFindingId)}" -> "${esc(l.toFindingId)}" [${attrs.join(", ")}];`);
  }
  lines.push("}");
  return lines.join("\n");
}

const VALIDATED = new Set(["validated", "confirmed"]);
const DEAD = new Set(["rejected", "false-positive", "remediated", "retest-passed"]);

function sevRank(s: string): number {
  const i = (SEVERITIES as readonly string[]).indexOf(s);
  return i < 0 ? 0 : i;
}

function nodeConfidence(f: Finding): number {
  return typeof f.confidence === "number" && f.confidence >= 0 && f.confidence <= 1 ? f.confidence : 0.5;
}

function initialCapabilities(fromState: string): Set<string> {
  const caps = new Set(["anonymous"]);
  if (fromState === "authenticated") caps.add("authenticated-session");
  return caps;
}

export function isChainReachable(pathIds: string[], byId: Map<string, Finding>, fromState = "anonymous"): boolean {
  const caps = initialCapabilities(fromState);
  for (const id of pathIds) {
    const f = byId.get(id);
    if (!f) return false;
    const pres = normalizeCapabilities(f.preconditions ?? []);
    if (!pres.every((p) => caps.has(p))) return false;
    for (const g of normalizeCapabilities(f.grants ?? [])) caps.add(g);
  }
  return true;
}

export function evaluateChainPath(
  pathIds: string[],
  findings: Finding[],
  links: FindingLink[],
): { status: "confirmed" | "candidate"; confidence: number; combinedSeverityCandidate: string; linkIds: string[]; missingLinks: string[] } {
  const byId = new Map(findings.map((f) => [f.id, f]));
  const linkIds: string[] = [];
  const missingLinks: string[] = [];
  let allHopsConfirmed = true;
  for (let i = 0; i + 1 < pathIds.length; i++) {
    const hop = links.find((l) => l.fromFindingId === pathIds[i] && l.toFindingId === pathIds[i + 1] && l.type === "enables" && l.status !== "rejected");
    if (!hop) {
      missingLinks.push(`${pathIds[i]}->${pathIds[i + 1]}`);
      allHopsConfirmed = false;
    } else {
      linkIds.push(hop.id);
      if (hop.status !== "confirmed") allHopsConfirmed = false;
    }
  }
  const nodesOk = pathIds.every((id) => VALIDATED.has(byId.get(id)?.status ?? ""));
  const status: "confirmed" | "candidate" = nodesOk && allHopsConfirmed && missingLinks.length === 0 ? "confirmed" : "candidate";
  let confidence = 1;
  for (const id of pathIds) confidence *= nodeConfidence(byId.get(id) ?? ({} as Finding));
  for (const lid of linkIds) {
    const l = links.find((x) => x.id === lid);
    if (l) confidence *= l.confidence;
  }
  let rank = 0;
  for (const id of pathIds) rank = Math.max(rank, sevRank(byId.get(id)?.severity ?? "info"));
  const terminal = byId.get(pathIds[pathIds.length - 1]);
  const escalate = pathIds.length - 1 >= 2 && linkIds.length === pathIds.length - 1
    && links.filter((l) => linkIds.includes(l.id)).every((l) => l.status === "confirmed")
    && terminal && VALIDATED.has(terminal.status);
  if (escalate) rank = Math.min(rank + 1, SEVERITIES.length - 1);
  return {
    status,
    confidence: Math.round(confidence * 1000) / 1000,
    combinedSeverityCandidate: SEVERITIES[rank],
    linkIds,
    missingLinks,
  };
}

function findCycles(adj: Map<string, Array<{ to: string }>>): string[][] {
  const cycles: string[][] = [];
  const seen = new Set<string>();
  const state = new Map<string, number>(); // 1 = in stack, 2 = done
  const stack: string[] = [];
  const visit = (node: string) => {
    state.set(node, 1);
    stack.push(node);
    for (const e of adj.get(node) ?? []) {
      const s = state.get(e.to) ?? 0;
      if (s === 1) {
        const cyc = [...stack.slice(stack.indexOf(e.to)), e.to];
        const key = [...new Set(cyc)].sort().join(">");
        if (!seen.has(key)) { seen.add(key); cycles.push(cyc); }
      } else if (s === 0) {
        visit(e.to);
      }
    }
    stack.pop();
    state.set(node, 2);
  };
  for (const n of adj.keys()) if (!state.has(n)) visit(n);
  return cycles;
}

function findMotifs(findings: Finding[]): MotifMatch[] {
  const live = findings.filter((f) => !DEAD.has(f.status));
  const tagsOf = (f: Finding) => new Set((f.tags ?? []).map((t) => t.toLowerCase().trim()));
  const grantsOf = (f: Finding) => normalizeCapabilities(f.grants ?? []);
  const presOf = (f: Finding) => normalizeCapabilities(f.preconditions ?? []);
  const out: MotifMatch[] = [];
  const seen = new Set<string>();
  const add = (name: string, ids: string[], rationale: string) => {
    const key = `${name}|${[...ids].sort().join(">")}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ name, findingIds: ids, rationale });
  };
  for (const a of live) {
    for (const b of live) {
      if (a.id === b.id) continue;
      // Object-ID disclosure enabling an IDOR / broken object authorization.
      if (grantsOf(a).includes("object-ids-known")
        && (presOf(b).includes("object-ids-known") || (b.cwe ?? "").toUpperCase() === "CWE-639" || tagsOf(b).has("idor"))) {
        add("idor-enablement", [a.id, b.id],
          `${a.id} discloses object identifiers that ${b.id} needs (IDOR/BOLA combination)`);
      }
      // SSRF / server-side reach enabling internal or cloud-metadata access findings.
      if (((a.cwe ?? "").toUpperCase() === "CWE-918" || tagsOf(a).has("ssrf") || grantsOf(a).includes("internal-network-reach"))
        && (presOf(b).includes("internal-network-reach") || presOf(b).includes("cloud-metadata-access") || tagsOf(b).has("internal-service"))) {
        add("ssrf-internal-access", [a.id, b.id],
          `${a.id} reaches internal services that ${b.id} depends on`);
      }
      // Weak/predictable session handling enabling anything behind authentication.
      if ((tagsOf(a).has("weak-session") || tagsOf(a).has("session-fixation") || tagsOf(a).has("predictable-token"))
        && presOf(b).includes("authenticated-session")) {
        add("weak-session-enablement", [a.id, b.id],
          `${a.id} weakens session establishment that ${b.id} relies on`);
      }
      // XSS combined with client-readable session material.
      if ((tagsOf(a).has("xss") || tagsOf(a).has("stored-xss") || (a.cwe ?? "").toUpperCase() === "CWE-79")
        && (presOf(b).includes("session-token-known") || grantsOf(b).includes("session-token-known") || tagsOf(b).has("token-readable-by-js"))) {
        add("xss-token-theft", [a.id, b.id],
          `${a.id} may expose session material that ${b.id} depends on`);
      }
    }
  }
  return out;
}

export function analyzeFindingGraph(
  findings: Finding[],
  links: FindingLink[],
  opts: { fromState?: string; maxHops?: number; appMap?: Record<string, unknown> | null } = {},
): GraphAnalysis {
  const fromState = opts.fromState === "authenticated" ? "authenticated" : "anonymous";
  const maxHops = Math.max(1, Math.min(opts.maxHops ?? 5, 8));
  const sensitiveKeys = sensitiveComponentKeys(opts.appMap ?? null);
  const byId = new Map(findings.map((f) => [f.id, f]));
  const liveLinks = links.filter((l) => l.status !== "rejected" && byId.has(l.fromFindingId) && byId.has(l.toFindingId));
  const enables = liveLinks.filter((l) => l.type === "enables");
  const adj = new Map<string, Array<{ to: string; link: FindingLink }>>();
  for (const l of enables) {
    adj.set(l.fromFindingId, [...(adj.get(l.fromFindingId) ?? []), { to: l.toFindingId, link: l }]);
  }

  // Enumerate simple enabling paths (nodes >= 2), then keep inclusion-maximal ones.
  const rawPaths: string[][] = [];
  const dfs = (node: string, path: string[]) => {
    if (path.length >= 2 && rawPaths.length < 500) rawPaths.push([...path]);
    if (path.length - 1 >= maxHops) return;
    for (const e of adj.get(node) ?? []) {
      if (path.includes(e.to)) continue;
      path.push(e.to);
      dfs(e.to, path);
      path.pop();
    }
  };
  for (const id of adj.keys()) dfs(id, [id]);
  const isSubpath = (a: string[], b: string[]) => {
    if (a.length >= b.length) return false;
    outer: for (let i = 0; i + a.length <= b.length; i++) {
      for (let j = 0; j < a.length; j++) if (b[i + j] !== a[j]) continue outer;
      return true;
    }
    return false;
  };
  const maximal = rawPaths.filter((p) => !rawPaths.some((q) => q !== p && isSubpath(p, q)));

  const chains: AttackChain[] = maximal.map((path) => {
    const ev = evaluateChainPath(path, findings, links);
    return {
      path,
      linkIds: ev.linkIds,
      status: ev.status,
      confidence: ev.confidence,
      combinedSeverityCandidate: ev.combinedSeverityCandidate,
      reachable: isChainReachable(path, byId, fromState),
      hops: path.length - 1,
      sensitive: path.some((id) => byId.get(id) && findingIsSensitive(byId.get(id) as Finding, sensitiveKeys)),
    };
    // Sensitive chains sort first (crown-jewel paths outrank equal-confidence noise).
  }).sort((a, b) => Number(b.sensitive) - Number(a.sensitive) || b.confidence - a.confidence || a.path.join(">").localeCompare(b.path.join(">")));

  const outDegree = new Map<string, number>();
  for (const l of enables) outDegree.set(l.fromFindingId, (outDegree.get(l.fromFindingId) ?? 0) + 1);
  const keystoneScore = new Map<string, { score: number; chains: number }>();
  for (const c of chains) {
    for (const id of c.path) {
      const cur = keystoneScore.get(id) ?? { score: 0, chains: 0 };
      cur.score += c.confidence + (c.sensitive ? 0.5 : 0);
      cur.chains += 1;
      keystoneScore.set(id, cur);
    }
  }
  const keystones: Keystone[] = findings.map((f) => {
    const ks = keystoneScore.get(f.id) ?? { score: 0, chains: 0 };
    const od = outDegree.get(f.id) ?? 0;
    return {
      findingId: f.id,
      score: Math.round((ks.score + od * 0.1) * 1000) / 1000,
      chains: ks.chains,
      outDegree: od,
      suspected: ["observed", "suspected"].includes(f.status),
    };
  }).filter((k) => k.chains > 0 || k.outDegree > 0)
    .sort((a, b) => b.score - a.score || a.findingId.localeCompare(b.findingId));

  const allGrants = new Map<string, Set<string>>();
  for (const f of findings) allGrants.set(f.id, new Set(normalizeCapabilities(f.grants ?? [])));
  const gaps: PreconditionGap[] = [];
  for (const f of findings) {
    if (DEAD.has(f.status)) continue;
    const pres = normalizeCapabilities(f.preconditions ?? []);
    if (!pres.length) continue;
    const grantedElsewhere = new Set<string>();
    for (const [id, gs] of allGrants) if (id !== f.id) for (const g of gs) grantedElsewhere.add(g);
    const missing = pres.filter((p) => !grantedElsewhere.has(p) && p !== "anonymous" && p !== "authenticated-session");
    if (missing.length) gaps.push({ findingId: f.id, missingPreconditions: missing });
  }

  const cycles = findCycles(new Map([...adj.entries()].map(([k, v]) => [k, v.map((e) => ({ to: e.to }))])));
  const clusterMap = new Map<string, string[]>();
  for (const f of findings) {
    const rc = redactSecrets(f.rootCause ?? "").trim();
    if (!rc) continue;
    const key = rc.toLowerCase().replace(/\s+/g, " ");
    clusterMap.set(key, [...(clusterMap.get(key) ?? []), f.id]);
  }
  const clusters: RootCauseCluster[] = [...clusterMap.entries()]
    .filter(([, ids]) => ids.length > 1)
    .map(([rootCause, findingIds]) => ({ rootCause, findingIds: [...findingIds].sort() }))
    .sort((a, b) => b.findingIds.length - a.findingIds.length);

  return {
    chains,
    keystones,
    gaps,
    cycles,
    clusters,
    motifs: findMotifs(findings),
    pendingSuggestions: links.filter((l) => l.status === "suggested").length,
    confirmedChains: chains.filter((c) => c.status === "confirmed").length,
    candidateChains: chains.filter((c) => c.status === "candidate").length,
    sensitiveChains: chains.filter((c) => c.sensitive).length,
  };
}
