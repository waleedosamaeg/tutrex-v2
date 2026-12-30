import { TutrexError, asRecord, optString, nowIso } from "./errors.js";
import { redactSecrets } from "./redact.js";
import type { ScopeConfig } from "./scope.js";
import { checkScope } from "./scope.js";

// ---------- Application Map ----------
export const APPMAP_SECTIONS = [
  "architecture", "technologies", "roles", "workflows", "dataCategories",
  "interfaces", "trustBoundaries", "authFlows", "integrations",
] as const;

export function emptyApplicationMap(): Record<string, unknown> {
  const out: Record<string, unknown> = {
    version: 1,
    updatedAt: nowIso(),
    unresolvedQuestions: [],
    assumptions: [],
  };
  for (const s of APPMAP_SECTIONS) out[s] = [];
  return out;
}

export function mergeApplicationMap(existing: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const out = { ...existing };
  for (const [k, v] of Object.entries(patch)) {
    if (k === "version" || k === "updatedAt") continue;
    if (!(APPMAP_SECTIONS as readonly string[]).includes(k) && k !== "unresolvedQuestions" && k !== "assumptions") {
      throw new TutrexError(`applicationMap: unknown section "${k}" (allowed: ${[...APPMAP_SECTIONS, "unresolvedQuestions", "assumptions"].join(", ")})`, "E_VALIDATION");
    }
    if (!Array.isArray(v)) throw new TutrexError(`applicationMap.${k} must be an array`, "E_VALIDATION");
    out[k] = v;
  }
  out.version = 1;
  out.updatedAt = nowIso();
  return out;
}

// ---------- Hypotheses ----------
export type HypothesisStatus = "proposed" | "investigating" | "needs-evidence" | "confirmed" | "rejected" | "inconclusive";
export const HYPOTHESIS_STATUSES: HypothesisStatus[] = ["proposed", "investigating", "needs-evidence", "confirmed", "rejected", "inconclusive"];

export interface Hypothesis {
  id: string;
  description: string;
  component: string;
  securityProperty: string;
  rationale: string;
  evidenceRefs: string[];
  contradictingEvidence: string[];
  preconditions: string[];
  confidence: number; // 0..1
  risk: { impact: number; likelihood: number }; // 1..5 each
  validationCost: number; // 1..5
  proposedValidation: string;
  requiredApprovals: string[];
  completionCriteria: string;
  status: HypothesisStatus;
  priorityScore: number;
  finalAssessment?: string;
  createdAt: string;
  updatedAt: string;
}

export function hypothesisPriority(h: Pick<Hypothesis, "confidence" | "risk" | "validationCost">): number {
  const score = h.confidence * h.risk.impact * h.risk.likelihood / Math.max(1, h.validationCost);
  return Math.round(score * 1000) / 1000;
}

export function validateHypothesisInput(raw: Record<string, unknown>): Omit<Hypothesis, "priorityScore" | "createdAt" | "updatedAt"> {
  const confidence = typeof raw.confidence === "number" ? raw.confidence : 0.5;
  if (confidence < 0 || confidence > 1) throw new TutrexError("hypothesis.confidence must be between 0 and 1", "E_VALIDATION");
  const riskRec = asRecord(raw.risk ?? {}, "hypothesis.risk");
  const impact = typeof riskRec.impact === "number" ? riskRec.impact : 3;
  const likelihood = typeof riskRec.likelihood === "number" ? riskRec.likelihood : 3;
  const validationCost = typeof raw.validationCost === "number" ? raw.validationCost : 3;
  for (const [name, v] of [["risk.impact", impact], ["risk.likelihood", likelihood], ["validationCost", validationCost]] as const) {
    if (v < 1 || v > 5) throw new TutrexError(`hypothesis.${name} must be between 1 and 5`, "E_VALIDATION");
  }
  const strArr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  return {
    id: String(raw.id ?? ""),
    description: String(raw.description ?? ""),
    component: String(raw.component ?? ""),
    securityProperty: String(raw.securityProperty ?? ""),
    rationale: String(raw.rationale ?? ""),
    evidenceRefs: strArr(raw.evidenceRefs),
    contradictingEvidence: strArr(raw.contradictingEvidence),
    preconditions: strArr(raw.preconditions),
    confidence,
    risk: { impact, likelihood },
    validationCost,
    proposedValidation: String(raw.proposedValidation ?? ""),
    requiredApprovals: strArr(raw.requiredApprovals),
    completionCriteria: String(raw.completionCriteria ?? ""),
    status: (HYPOTHESIS_STATUSES.includes(raw.status as HypothesisStatus) ? raw.status : "proposed") as HypothesisStatus,
    finalAssessment: optString(raw.finalAssessment),
  };
}

// ---------- Coverage ----------
export type CoverageStatus = "not-reviewed" | "planned" | "in-progress" | "partially-reviewed" | "reviewed" | "not-applicable" | "unable-to-assess";
export const COVERAGE_STATUSES: CoverageStatus[] = ["not-reviewed", "planned", "in-progress", "partially-reviewed", "reviewed", "not-applicable", "unable-to-assess"];

export interface CoverageDomain {
  id: string;
  domain: string;
  reference: string;
  referenceVersion: string;
  requirement: string;
  status: CoverageStatus;
  evidenceRefs: string[];
  relatedFindings: string[];
  exclusionReason?: string;
  remainingWork: string;
  priority: number; // 1..5
}

const SEED_DOMAINS: Array<[string, string, string, string]> = [
  ["info-gathering", "Information Gathering", "OWASP WSTG", "4.2"],
  ["config-deployment", "Configuration & Deployment Management", "OWASP WSTG", "4.2"],
  ["identity-management", "Identity Management", "OWASP WSTG", "4.2"],
  ["authentication", "Authentication Testing", "OWASP WSTG / OWASP ASVS", "4.2 / 5.0"],
  ["authorization", "Authorization Testing", "OWASP WSTG / OWASP ASVS", "4.2 / 5.0"],
  ["session-management", "Session Management", "OWASP WSTG", "4.2"],
  ["input-validation", "Input Validation", "OWASP WSTG / OWASP ASVS", "4.2 / 5.0"],
  ["error-handling", "Error Handling", "OWASP WSTG", "4.2"],
  ["cryptography", "Cryptography", "OWASP WSTG / OWASP ASVS", "4.2 / 5.0"],
  ["business-logic", "Business Logic", "OWASP WSTG", "4.2"],
  ["client-side", "Client-Side Testing", "OWASP WSTG", "4.2"],
  ["api-security", "API Security", "OWASP API Security Top 10", "2023"],
];

export function seedCoverage(): { version: 1; referenceNote: string; domains: CoverageDomain[] } {
  return {
    version: 1,
    referenceNote: "Seeded from OWASP WSTG 4.2 / ASVS 5.0 / API Security 2023 headings. Reference freshness must be verified per docs/SECURITY_AND_SCOPE.md before relying on specifics; coverage tracks review state, never proves security.",
    domains: SEED_DOMAINS.map(([id, domain, reference, referenceVersion], i) => ({
      id, domain, reference, referenceVersion,
      requirement: `Review ${domain} controls appropriate to this application`,
      status: "not-reviewed" as CoverageStatus,
      evidenceRefs: [], relatedFindings: [], remainingWork: "initial review", priority: 3,
    })),
  };
}

// ---------- Findings ----------
export const FINDING_STATUSES = ["observed", "suspected", "validated", "confirmed", "rejected", "false-positive", "remediated", "retest-passed", "retest-failed"] as const;
export type FindingStatus = (typeof FINDING_STATUSES)[number];
export const SEVERITIES = ["info", "low", "medium", "high", "critical"] as const;

export interface Finding {
  id: string;
  title: string;
  affectedAsset: string;
  component?: string;
  description: string;
  evidenceRefs: string[];
  reproductionSteps: string[];
  impact: string;
  severity: string;
  severityRationale: string;
  confidence: number;
  status: FindingStatus;
  existingMitigations?: string;
  rootCause?: string;
  remediation: string;
  retestStatus?: string;
  hypothesisId?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface FindingGateResult {
  passed: boolean;
  score: number; // 0..100 evidence-quality score
  missing: string[];
  checks: Array<{ name: string; ok: boolean; detail: string }>;
  scopeAuthorized: boolean;
  duplicateOf?: string;
}

export function evaluateFindingGate(finding: Finding, scope: ScopeConfig | null, allFindings: Finding[]): FindingGateResult {
  const checks: FindingGateResult["checks"] = [];
  const evidenceOk = Array.isArray(finding.evidenceRefs) && finding.evidenceRefs.length > 0;
  checks.push({ name: "evidence", ok: evidenceOk, detail: evidenceOk ? `${finding.evidenceRefs.length} evidence ref(s)` : "no evidence references recorded" });
  const reproOk = Array.isArray(finding.reproductionSteps) && finding.reproductionSteps.length > 0;
  checks.push({ name: "reproducibility", ok: reproOk, detail: reproOk ? "reproduction steps recorded" : "reproduction steps missing" });
  const impactOk = Boolean(finding.impact && finding.impact.trim().length > 0);
  checks.push({ name: "impact", ok: impactOk, detail: impactOk ? "impact described" : "impact missing" });
  const sevOk = Boolean(finding.severityRationale && finding.severityRationale.trim().length > 0) && (SEVERITIES as readonly string[]).includes(finding.severity);
  checks.push({ name: "severity-justification", ok: sevOk, detail: sevOk ? "severity rationale present" : "severity rationale missing or severity invalid" });
  const confOk = typeof finding.confidence === "number" && finding.confidence >= 0 && finding.confidence <= 1;
  checks.push({ name: "confidence", ok: confOk, detail: confOk ? `confidence ${finding.confidence}` : "confidence out of range" });
  let scopeAuthorized = false;
  if (scope) {
    const check = checkScope(scope, finding.affectedAsset);
    scopeAuthorized = check.authorized;
    checks.push({ name: "scope", ok: scopeAuthorized, detail: scopeAuthorized ? "asset is authorized" : `asset NOT authorized: ${check.reason}` });
  } else {
    checks.push({ name: "scope", ok: false, detail: "no scope available to verify" });
  }
  const remediationOk = Boolean(finding.remediation && finding.remediation.trim().length > 0);
  checks.push({ name: "remediation", ok: remediationOk, detail: remediationOk ? "remediation present" : "remediation missing" });
  const norm = (s: string) => redactSecrets(s).toLowerCase().replace(/\s+/g, " ").trim();
  const dup = allFindings.find((f) => f.id !== finding.id && norm(f.title) === norm(finding.title) && norm(f.affectedAsset) === norm(finding.affectedAsset));
  checks.push({ name: "duplicate", ok: !dup, detail: dup ? `possible duplicate of ${dup.id}` : "no obvious duplicate" });

  const weights: Record<string, number> = { evidence: 25, reproducibility: 15, impact: 15, "severity-justification": 10, confidence: 10, scope: 15, remediation: 5, duplicate: 5 };
  let score = 0;
  for (const c of checks) if (c.ok) score += weights[c.name] ?? 0;
  const missing = checks.filter((c) => !c.ok).map((c) => c.name);
  const mustPass = ["evidence", "reproducibility", "impact", "scope"];
  const passed = mustPass.every((m) => checks.find((c) => c.name === m)?.ok) && score >= 70;
  return { passed, score, missing, checks, scopeAuthorized, duplicateOf: dup?.id };
}

export function reportQualityScorecard(finding: Finding, gate: FindingGateResult): Array<{ criterion: string; score: number; note: string }> {
  const byName = Object.fromEntries(gate.checks.map((c) => [c.name, c]));
  const rootCauseOk = Boolean(finding.rootCause && finding.rootCause.trim().length > 0);
  return [
    { criterion: "accuracy/scope", score: byName.scope?.ok ? 1 : 0, note: byName.scope?.detail ?? "" },
    { criterion: "reproducibility", score: byName.reproducibility?.ok ? 1 : 0, note: byName.reproducibility?.detail ?? "" },
    { criterion: "evidence completeness", score: byName.evidence?.ok ? 1 : 0, note: byName.evidence?.detail ?? "" },
    { criterion: "impact explanation", score: byName.impact?.ok ? 1 : 0, note: byName.impact?.detail ?? "" },
    { criterion: "severity justification", score: byName["severity-justification"]?.ok ? 1 : 0, note: byName["severity-justification"]?.detail ?? "" },
    { criterion: "root-cause analysis", score: rootCauseOk ? 1 : 0, note: rootCauseOk ? "root cause recorded" : "root cause not recorded" },
    { criterion: "remediation quality", score: byName.remediation?.ok ? 1 : 0, note: byName.remediation?.detail ?? "" },
    { criterion: "duplicate detection", score: byName.duplicate?.ok ? 1 : 0, note: byName.duplicate?.detail ?? "" },
  ];
}
