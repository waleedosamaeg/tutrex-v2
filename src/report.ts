import type { ScopeConfig } from "./scope.js";
import type { Finding, FindingLink } from "./intel.js";
import { evaluateFindingGate, reportQualityScorecard } from "./intel.js";
import { analyzeFindingGraph, graphToMermaid } from "./chains.js";
import { redactSecrets } from "./redact.js";

export type ReportType = "technical" | "executive" | "remediation" | "retest" | "progress";

function sevRank(s: string): number {
  return ["info", "low", "medium", "high", "critical"].indexOf(s);
}

function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort((a, b) => sevRank(b.severity) - sevRank(a.severity) || a.id.localeCompare(b.id));
}

function findingBlock(f: Finding, scope: ScopeConfig | null, all: Finding[], links: FindingLink[] = []): string {
  const gate = evaluateFindingGate(f, scope, all);
  const scorecard = reportQualityScorecard(f, gate);
  const total = scorecard.reduce((a, c) => a + c.score, 0);
  const lines = [
    `### ${f.id} — ${redactSecrets(f.title)}`,
    "",
    `- **Affected asset:** ${redactSecrets(f.affectedAsset)}${f.component ? ` (${redactSecrets(f.component)})` : ""}`,
    `- **Severity:** ${f.severity} — ${redactSecrets(f.severityRationale)}`,
    `- **Confidence:** ${f.confidence} · **Status:** ${f.status}`,
    `- **Impact:** ${redactSecrets(f.impact)}`,
    `- **Evidence:** ${f.evidenceRefs.length ? f.evidenceRefs.map((e) => `\`${redactSecrets(e)}\``).join(", ") : "(none recorded)"}`,
    `- **Reproduction:** ${f.reproductionSteps.length ? f.reproductionSteps.map((s) => redactSecrets(s)).join(" → ") : "(not recorded)"}`,
    `- **Remediation:** ${redactSecrets(f.remediation)}`,
  ];
  if (f.rootCause) lines.push(`- **Root cause:** ${redactSecrets(f.rootCause)}`);
  if (f.existingMitigations) lines.push(`- **Existing mitigations:** ${redactSecrets(f.existingMitigations)}`);
  const related = links.filter((l) => l.status !== "rejected" && (l.fromFindingId === f.id || l.toFindingId === f.id));
  if (related.length) {
    lines.push(`- **Linked findings:** ${related.map((l) => l.fromFindingId === f.id
      ? `${l.id} --${l.type}--> ${l.toFindingId} (${l.status})`
      : `${l.id} ${l.fromFindingId} --${l.type}-->`).join("; ")}`);
  }
  lines.push(`- **Evidence-quality gate:** ${gate.passed ? "passed" : "NOT passed"} (score ${gate.score}/100)`);
  lines.push(`- **Report quality:** ${total}/${scorecard.length} criteria met`);
  return lines.join("\n");
}

export function generateReport(input: {
  type: ReportType;
  projectName: string;
  projectId: string;
  phase: string;
  scope: ScopeConfig | null;
  findings: Finding[];
  links?: FindingLink[];
  appMap?: Record<string, unknown>;
  hypotheses?: Array<Record<string, unknown>>;
  coverage?: { domains?: Array<Record<string, unknown>> };
  tasks?: Array<Record<string, unknown>>;
  generatedAt: string;
}): string {
  const { type, findings } = input;
  const graph = analyzeFindingGraph(findings, input.links ?? [], { appMap: input.appMap ?? null });
  const byId = new Map(findings.map((f) => [f.id, f]));
  const chainLine = (c: ReturnType<typeof analyzeFindingGraph>["chains"][number]) =>
    `- ${c.path.map((id) => `${id} (${redactSecrets(byId.get(id)?.title ?? id)})`).join(" -> ")} — combined-severity candidate **${c.combinedSeverityCandidate}**, confidence ${c.confidence}, ${c.reachable ? "reachable" : "NOT reachable"} from anonymous (chain status: ${c.status})${c.sensitive ? " · ★ touches sensitive components/data" : ""}`;
  let chainsSection = graph.chains.length
    ? [
        ...(graph.chains.filter((c) => c.status === "confirmed").length
          ? [`\n### Confirmed attack chains (${graph.chains.filter((c) => c.status === "confirmed").length})\n`, ...graph.chains.filter((c) => c.status === "confirmed").map(chainLine)]
          : []),
        ...(graph.candidateChains
          ? [`\n### Candidate chains (${graph.candidateChains}) — NOT confirmed: at least one node is unverified or a hop link is only suggested\n`, ...graph.chains.filter((c) => c.status === "candidate").map(chainLine)]
          : []),
        ...(graph.keystones.length ? [`\nKeystone finding(s) (fixing breaks the most chains): ${graph.keystones.slice(0, 3).map((k) => `${k.findingId} (score ${k.score})`).join(", ")}`] : []),
      ].join("\n")
    : "\n- none derived (need at least two findings joined by an 'enables' link)";
  if (graph.chains.length) {
    // Embed a Mermaid diagram of the top chains (sensitive paths first);
    // dashed edges = suggested links, highlighted nodes = sensitive surface.
    const diagramIds = new Set(graph.chains.slice(0, 8).flatMap((c) => c.path));
    const diagramFindings = findings.filter((f) => diagramIds.has(f.id));
    const diagramLinks = (input.links ?? []).filter((l) => diagramIds.has(l.fromFindingId) && diagramIds.has(l.toFindingId));
    if (diagramLinks.length) {
      chainsSection += `\n\n\`\`\`mermaid\n${graphToMermaid(diagramFindings, diagramLinks, input.appMap ?? null)}\n\`\`\``;
    }
  }
  const confirmed = sortFindings(findings.filter((f) => ["confirmed", "validated"].includes(f.status)));
  const suspected = sortFindings(findings.filter((f) => ["observed", "suspected"].includes(f.status)));
  const remediated = sortFindings(findings.filter((f) => ["remediated", "retest-passed", "retest-failed"].includes(f.status)));
  const header = `# ${input.projectName} — ${labelFor(type)} Report\n\n> Generated ${input.generatedAt} · Project \`${input.projectId}\` · Phase ${input.phase}\n> Unverified observations are reported separately and are never presented as confirmed vulnerabilities.\n`;
  switch (type) {
    case "executive": {
      const bySev = ["critical", "high", "medium", "low", "info"].map((s) => `${s}: ${confirmed.filter((f) => f.severity === s).length}`).join(", ");
      const keystoneLine = graph.keystones[0]
        ? `\nHighest-leverage fix: **${graph.keystones[0].findingId}** — it sits in ${graph.keystones[0].chains} derived chain(s) (breaks the most attack paths per fix).`
        : "";
      const clusterLine = graph.clusters.length
        ? `\nRoot-cause theme(s): ${graph.clusters.map((c) => `${c.findingIds.length} findings share one root cause (${c.findingIds.join(", ")})`).join("; ")}.`
        : "";
      const sensitiveLine = graph.sensitiveChains
        ? `\n★ ${graph.sensitiveChains} chain(s) touch sensitive components/data — prioritize those attack paths.`
        : "";
      return `${header}\n## Summary\n\n${confirmed.length} confirmed/validated finding(s) (${bySev}). ${suspected.length} unverified observation(s) are excluded from confirmed counts. Derived attack chains: ${graph.confirmedChains} confirmed, ${graph.candidateChains} candidate (candidates are never counted as confirmed).${keystoneLine}${clusterLine}${sensitiveLine}\n\n## Confirmed issues (title + severity)\n${confirmed.length ? confirmed.map((f) => `- **${redactSecrets(f.title)}** (${f.severity}) — ${redactSecrets(f.affectedAsset)}`).join("\n") : "- none"}\n\n## Attack chains\n${chainsSection}\n`;
    }
    case "remediation": {
      const keystoneRank = new Map(graph.keystones.map((k) => [k.findingId, k.score]));
      const targets = [...confirmed, ...remediated].sort((a, b) =>
        (keystoneRank.get(b.id) ?? 0) - (keystoneRank.get(a.id) ?? 0) || sevRank(b.severity) - sevRank(a.severity));
      return `${header}\n## Remediation backlog\n\n> Ordered keystone-first: findings that break the most derived attack chains come before severity-only order.\n${targets.length ? targets.map((f) => findingBlock(f, input.scope, findings, input.links ?? [])).join("\n\n") : "- no confirmed findings requiring remediation"}\n\n## Attack chains this backlog should break\n${chainsSection}\n`;
    }
    case "retest": {
      const targets = remediated.length ? remediated : confirmed;
      return `${header}\n## Retest report\n${targets.length ? targets.map((f) => `${findingBlock(f, input.scope, findings, input.links ?? [])}\n- **Retest status:** ${redactSecrets(f.retestStatus ?? f.status)}`).join("\n\n") : "- no findings in retest scope"}\n\n## Chains to re-verify end-to-end (a fixed node must actually break the chain)\n${chainsSection}\n`;
    }
    case "progress": {
      const tasks = input.tasks ?? [];
      const done = tasks.filter((t) => t.status === "completed").length;
      const domains = input.coverage?.domains ?? [];
      const reviewed = domains.filter((d) => ["reviewed", "partially-reviewed"].includes(String(d.status))).length;
      return `${header}\n## Progress summary\n\n- Tasks completed: ${done}/${tasks.length}\n- Coverage domains reviewed: ${reviewed}/${domains.length}\n- Hypotheses tracked: ${(input.hypotheses ?? []).length}\n- Findings: ${findings.length} total (${confirmed.length} confirmed/validated, ${suspected.length} unverified)\n- Finding graph: ${(input.links ?? []).length} link(s), ${graph.pendingSuggestions} suggested pending decision, ${graph.confirmedChains} confirmed + ${graph.candidateChains} candidate attack chain(s), ${graph.gaps.length} precondition gap(s)\n\nRecent completed tasks:\n${tasks.filter((t) => t.status === "completed").slice(-10).map((t) => `- \`${String(t.taskId)}\` ${redactSecrets(String(t.objective ?? ""))}`).join("\n") || "- (none)"}\n`;
    }
    case "technical":
    default: {
      const parts = [header, `\n## Confirmed findings (${confirmed.length})\n`];
      parts.push(confirmed.length ? confirmed.map((f) => findingBlock(f, input.scope, findings, input.links ?? [])).join("\n\n") : "- none");
      parts.push(`\n## Attack chains & combined impact\n${chainsSection}`);
      parts.push(`\n## Unverified observations (${suspected.length}) — not vulnerabilities\n`);
      parts.push(suspected.length ? suspected.map((f) => findingBlock(f, input.scope, findings, input.links ?? [])).join("\n\n") : "- none");
      if (remediated.length) {
        parts.push(`\n## Remediated / retested (${remediated.length})\n`);
        parts.push(remediated.map((f) => findingBlock(f, input.scope, findings, input.links ?? [])).join("\n\n"));
      }
      parts.push(`\n## Scope & authorization\n\nAuthorization status: **${input.scope?.authorization.status ?? "unknown"}**. Authorized assets: ${input.scope?.authorized.map((r) => r.target).join(", ") || "(none recorded)"}.\n`);
      return parts.join("\n") + "\n";
    }
  }
}

function labelFor(type: ReportType): string {
  return { technical: "Technical", executive: "Executive Summary", remediation: "Remediation", retest: "Retest", progress: "Progress" }[type];
}
