import type { ScopeConfig } from "./scope.js";
import type { Finding } from "./intel.js";
import { evaluateFindingGate, reportQualityScorecard } from "./intel.js";
import { redactSecrets } from "./redact.js";

export type ReportType = "technical" | "executive" | "remediation" | "retest" | "progress";

function sevRank(s: string): number {
  return ["info", "low", "medium", "high", "critical"].indexOf(s);
}

function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort((a, b) => sevRank(b.severity) - sevRank(a.severity) || a.id.localeCompare(b.id));
}

function findingBlock(f: Finding, scope: ScopeConfig | null, all: Finding[]): string {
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
  hypotheses?: Array<Record<string, unknown>>;
  coverage?: { domains?: Array<Record<string, unknown>> };
  tasks?: Array<Record<string, unknown>>;
  generatedAt: string;
}): string {
  const { type, findings } = input;
  const confirmed = sortFindings(findings.filter((f) => ["confirmed", "validated"].includes(f.status)));
  const suspected = sortFindings(findings.filter((f) => ["observed", "suspected"].includes(f.status)));
  const remediated = sortFindings(findings.filter((f) => ["remediated", "retest-passed", "retest-failed"].includes(f.status)));
  const header = `# ${input.projectName} — ${labelFor(type)} Report\n\n> Generated ${input.generatedAt} · Project \`${input.projectId}\` · Phase ${input.phase}\n> Unverified observations are reported separately and are never presented as confirmed vulnerabilities.\n`;
  switch (type) {
    case "executive": {
      const bySev = ["critical", "high", "medium", "low", "info"].map((s) => `${s}: ${confirmed.filter((f) => f.severity === s).length}`).join(", ");
      return `${header}\n## Summary\n\n${confirmed.length} confirmed/validated finding(s) (${bySev}). ${suspected.length} unverified observation(s) are excluded from confirmed counts.\n\n## Confirmed issues (title + severity)\n${confirmed.length ? confirmed.map((f) => `- **${redactSecrets(f.title)}** (${f.severity}) — ${redactSecrets(f.affectedAsset)}`).join("\n") : "- none"}\n`;
    }
    case "remediation": {
      const targets = [...confirmed, ...remediated];
      return `${header}\n## Remediation backlog\n${targets.length ? targets.map((f) => findingBlock(f, input.scope, findings)).join("\n\n") : "- no confirmed findings requiring remediation"}\n`;
    }
    case "retest": {
      const targets = remediated.length ? remediated : confirmed;
      return `${header}\n## Retest report\n${targets.length ? targets.map((f) => `${findingBlock(f, input.scope, findings)}\n- **Retest status:** ${redactSecrets(f.retestStatus ?? f.status)}`).join("\n\n") : "- no findings in retest scope"}\n`;
    }
    case "progress": {
      const tasks = input.tasks ?? [];
      const done = tasks.filter((t) => t.status === "completed").length;
      const domains = input.coverage?.domains ?? [];
      const reviewed = domains.filter((d) => ["reviewed", "partially-reviewed"].includes(String(d.status))).length;
      return `${header}\n## Progress summary\n\n- Tasks completed: ${done}/${tasks.length}\n- Coverage domains reviewed: ${reviewed}/${domains.length}\n- Hypotheses tracked: ${(input.hypotheses ?? []).length}\n- Findings: ${findings.length} total (${confirmed.length} confirmed/validated, ${suspected.length} unverified)\n\nRecent completed tasks:\n${tasks.filter((t) => t.status === "completed").slice(-10).map((t) => `- \`${String(t.taskId)}\` ${redactSecrets(String(t.objective ?? ""))}`).join("\n") || "- (none)"}\n`;
    }
    case "technical":
    default: {
      const parts = [header, `\n## Confirmed findings (${confirmed.length})\n`];
      parts.push(confirmed.length ? confirmed.map((f) => findingBlock(f, input.scope, findings)).join("\n\n") : "- none");
      parts.push(`\n## Unverified observations (${suspected.length}) — not vulnerabilities\n`);
      parts.push(suspected.length ? suspected.map((f) => findingBlock(f, input.scope, findings)).join("\n\n") : "- none");
      if (remediated.length) {
        parts.push(`\n## Remediated / retested (${remediated.length})\n`);
        parts.push(remediated.map((f) => findingBlock(f, input.scope, findings)).join("\n\n"));
      }
      parts.push(`\n## Scope & authorization\n\nAuthorization status: **${input.scope?.authorization.status ?? "unknown"}**. Authorized assets: ${input.scope?.authorized.map((r) => r.target).join(", ") || "(none recorded)"}.\n`);
      return parts.join("\n") + "\n";
    }
  }
}

function labelFor(type: ReportType): string {
  return { technical: "Technical", executive: "Executive Summary", remediation: "Remediation", retest: "Retest", progress: "Progress" }[type];
}
