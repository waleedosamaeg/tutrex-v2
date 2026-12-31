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

export const FINDING_KINDS = ["vulnerability", "weakness", "misconfiguration", "information-disclosure", "hardening", "observation"] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];

export interface Finding {
  id: string;
  title: string;
  affectedAsset: string;
  component?: string;
  /** Stable Application Map entry id for component, when the map assigns ids. */
  componentId?: string;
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
  // Finding-graph enrichment (all optional, backward compatible):
  kind?: FindingKind | string;
  tags?: string[];
  cwe?: string;
  owasp?: string;
  endpoint?: string;
  parameter?: string;
  observedAsRole?: string;
  /** Canonical capabilities an attacker/tester must already have (see CAPABILITIES). */
  preconditions?: string[];
  /** Canonical capabilities this finding grants once exploited/observed. */
  grants?: string[];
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

// ---------- Finding graph: capabilities, links, deterministic suggestions ----------

/**
 * Canonical attacker/tester capability vocabulary. Matching preconditions to
 * grants only works reliably when both sides use the same words, so free text
 * is normalized through this table (English variants + Arabic aliases); unknown
 * values fall back to a slug so nothing is ever rejected silently.
 */
export const CAPABILITIES = [
  "anonymous", "authenticated-session", "low-privileged-user", "privileged-user",
  "admin-access", "session-token-known", "token-of-other-user", "object-ids-known",
  "internal-network-reach", "cloud-metadata-access", "file-read", "source-known",
] as const;

const CAPABILITY_ALIASES: Record<string, string> = {
  "authenticated": "authenticated-session",
  "auth-session": "authenticated-session",
  "logged-in": "authenticated-session",
  "valid-session": "authenticated-session",
  "جلسة-مصادقة": "authenticated-session",
  "جلسة-صالحة": "authenticated-session",
  "مستخدم-عادي": "low-privileged-user",
  "low-priv-user": "low-privileged-user",
  "low-privileged": "low-privileged-user",
  "privileged": "privileged-user",
  "صلاحيات-عالية": "privileged-user",
  "admin": "admin-access",
  "صلاحيات-مدير": "admin-access",
  "وصول-مدير": "admin-access",
  "token-known": "session-token-known",
  "session-token": "session-token-known",
  "توكن-الجلسة": "session-token-known",
  "معرفة-توكن-الجلسة": "session-token-known",
  "other-user-token": "token-of-other-user",
  "توكن-مستخدم-آخر": "token-of-other-user",
  "object-ids": "object-ids-known",
  "object-id-known": "object-ids-known",
  "user-ids-known": "object-ids-known",
  "ids-known": "object-ids-known",
  "معرفات-الكائنات": "object-ids-known",
  "معرفة-معرفات": "object-ids-known",
  "internal-access": "internal-network-reach",
  "internal-reach": "internal-network-reach",
  "ssrf-internal": "internal-network-reach",
  "الوصول-للشبكة-الداخلية": "internal-network-reach",
  "metadata-access": "cloud-metadata-access",
  "الوصول-لبيانات-السحابة": "cloud-metadata-access",
  "file-disclosure": "file-read",
  "قراءة-ملفات": "file-read",
  "source-code-known": "source-known",
  "code-known": "source-known",
  "معرفة-الكود": "source-known",
};

export function normalizeCapability(raw: unknown): string {
  const slug = String(raw ?? "").trim().toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/[^a-z0-9\u0600-\u06FF-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  if (!slug) return "";
  return CAPABILITY_ALIASES[slug] ?? slug;
}

export function normalizeCapabilities(values: unknown): string[] {
  const arr = Array.isArray(values) ? values : [];
  return [...new Set(arr.map(normalizeCapability).filter(Boolean))];
}

export const LINK_TYPES = ["enables", "same-root-cause", "duplicate-of", "amplifies-impact", "mitigates", "related-to"] as const;
export type LinkType = (typeof LINK_TYPES)[number];
export const LINK_STATUSES = ["suggested", "confirmed", "rejected"] as const;
export type LinkStatus = (typeof LINK_STATUSES)[number];
/** Link types whose direction is meaningless: stored once with an ordered pair. */
export const SYMMETRIC_LINK_TYPES: ReadonlySet<string> = new Set(["same-root-cause", "duplicate-of", "related-to"]);

export interface FindingLink {
  id: string;
  fromFindingId: string;
  toFindingId: string;
  type: LinkType;
  status: LinkStatus;
  confidence: number; // 0..1
  rationale: string;
  evidenceRefs: string[];
  /** Deterministic rule that proposed this link, when machine-suggested. */
  suggestedByRule?: string;
  createdBySession?: string | null;
  createdByTask?: string | null;
  /** Note recorded when a suggested link is accepted/rejected. */
  decisionNote?: string;
  createdAt: string;
  updatedAt: string;
}

export function sanitizeLinkId(value: string): string {
  return String(value).replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "x";
}

export function linkIdFor(fromFindingId: string, toFindingId: string, type: string): string {
  const [a, b] = SYMMETRIC_LINK_TYPES.has(type) && fromFindingId > toFindingId
    ? [toFindingId, fromFindingId]
    : [fromFindingId, toFindingId];
  return `LNK-${sanitizeLinkId(a)}-${sanitizeLinkId(b)}-${type}`;
}

export function validateLinkInput(raw: Record<string, unknown>): Omit<FindingLink, "createdAt" | "updatedAt"> {
  const strArr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const fromFindingId = String(raw.fromFindingId ?? "").trim();
  const toFindingId = String(raw.toFindingId ?? "").trim();
  if (!fromFindingId || !toFindingId) throw new TutrexError("link requires fromFindingId and toFindingId", "E_VALIDATION");
  if (fromFindingId === toFindingId) throw new TutrexError("a finding cannot link to itself", "E_VALIDATION");
  const type = String(raw.type ?? "related-to");
  if (!(LINK_TYPES as readonly string[]).includes(type)) {
    throw new TutrexError(`link type must be one of ${LINK_TYPES.join(", ")}`, "E_VALIDATION");
  }
  const status = String(raw.status ?? "suggested");
  if (!(LINK_STATUSES as readonly string[]).includes(status)) {
    throw new TutrexError(`link status must be one of ${LINK_STATUSES.join(", ")}`, "E_VALIDATION");
  }
  const confidence = typeof raw.confidence === "number" ? raw.confidence : 0.5;
  if (confidence < 0 || confidence > 1) throw new TutrexError("link.confidence must be between 0 and 1", "E_VALIDATION");
  const rationale = String(raw.rationale ?? "").trim();
  if (status === "confirmed" && !rationale) {
    throw new TutrexError("a confirmed link requires a rationale (--rationale): the tool suggests, the agent/human confirms with reasons", "E_VALIDATION");
  }
  let { fromFindingId: from, toFindingId: to } = { fromFindingId, toFindingId };
  if (SYMMETRIC_LINK_TYPES.has(type) && from > to) [from, to] = [to, from];
  return {
    id: String(raw.id ?? "").trim() || linkIdFor(from, to, type),
    fromFindingId: from,
    toFindingId: to,
    type: type as LinkType,
    status: status as LinkStatus,
    confidence,
    rationale,
    evidenceRefs: strArr(raw.evidenceRefs),
    suggestedByRule: optString(raw.suggestedByRule),
    createdBySession: optString(raw.createdBySession) ?? null,
    createdByTask: optString(raw.createdByTask) ?? null,
    decisionNote: optString(raw.decisionNote),
  };
}

export interface SuggestedLink {
  fromFindingId: string;
  toFindingId: string;
  type: LinkType;
  confidence: number;
  rationale: string;
  suggestedByRule: string;
}

function normText(s: string): string {
  return redactSecrets(s).toLowerCase().replace(/\s+/g, " ").trim();
}

function titleTokens(title: string): Set<string> {
  const stop = new Set(["the", "a", "an", "on", "in", "of", "to", "missing", "weak", "issue", "vulnerability"]);
  return new Set(normText(title).split(/[^a-z0-9\u0600-\u06FF]+/).filter((t) => t.length > 2 && !stop.has(t)));
}

/**
 * Deterministic link suggestions for one candidate finding against existing
 * findings. Suggestions are ALWAYS status "suggested" when persisted — the
 * engine proposes with named rules and scores, never confirms.
 */
export function suggestLinksFor(candidate: Finding, existing: Finding[], existingLinks: FindingLink[] = []): SuggestedLink[] {
  const taken = new Set(existingLinks.map((l) => `${l.fromFindingId}|${l.toFindingId}|${l.type}`));
  const suggestedTaken = new Set<string>();
  const out = new Map<string, SuggestedLink>();
  const push = (s: SuggestedLink) => {
    const key = `${s.fromFindingId}|${s.toFindingId}|${s.type}`;
    const symKey = `${s.toFindingId}|${s.fromFindingId}|${s.type}`;
    if (s.fromFindingId === s.toFindingId || taken.has(key) || suggestedTaken.has(key)) return;
    if (SYMMETRIC_LINK_TYPES.has(s.type) && (taken.has(symKey) || suggestedTaken.has(symKey))) return;
    const prev = out.get(key);
    if (!prev || s.confidence > prev.confidence) out.set(key, s);
    suggestedTaken.add(key);
  };
  const candPre = normalizeCapabilities(candidate.preconditions ?? []);
  const candGrants = normalizeCapabilities(candidate.grants ?? []);
  const candTags = new Set((candidate.tags ?? []).map((t) => t.toLowerCase().trim()).filter(Boolean));
  const candRoot = normText(candidate.rootCause ?? "");
  const candTokens = titleTokens(candidate.title ?? "");

  for (const other of existing) {
    if (other.id === candidate.id) continue;
    const otherPre = normalizeCapabilities(other.preconditions ?? []);
    const otherGrants = normalizeCapabilities(other.grants ?? []);
    const matched1 = candPre.filter((c) => otherGrants.includes(c));
    for (const cap of matched1) {
      push({
        fromFindingId: other.id, toFindingId: candidate.id, type: "enables", confidence: 0.8,
        rationale: `${other.id} grants '${cap}' which ${candidate.id} requires as a precondition`,
        suggestedByRule: "precondition-match",
      });
    }
    const matched2 = otherPre.filter((c) => candGrants.includes(c));
    for (const cap of matched2) {
      push({
        fromFindingId: candidate.id, toFindingId: other.id, type: "enables", confidence: 0.8,
        rationale: `${candidate.id} grants '${cap}' which ${other.id} requires as a precondition`,
        suggestedByRule: "precondition-match",
      });
    }
    const otherRoot = normText(other.rootCause ?? "");
    if (candRoot && otherRoot && candRoot === otherRoot) {
      push({
        fromFindingId: candidate.id, toFindingId: other.id, type: "same-root-cause", confidence: 0.85,
        rationale: `identical rootCause recorded for both findings`,
        suggestedByRule: "same-root-cause",
      });
    }
    if (normText(candidate.title) === normText(other.title) && normText(candidate.affectedAsset) === normText(other.affectedAsset)) {
      push({
        fromFindingId: candidate.id, toFindingId: other.id, type: "duplicate-of", confidence: 0.7,
        rationale: `same normalized title on the same asset`,
        suggestedByRule: "duplicate-title-asset",
      });
    }
    if (candidate.cwe && other.cwe && candidate.cwe.toUpperCase() === other.cwe.toUpperCase()
      && normText(candidate.affectedAsset) === normText(other.affectedAsset)) {
      push({
        fromFindingId: candidate.id, toFindingId: other.id, type: "related-to", confidence: 0.55,
        rationale: `same CWE (${candidate.cwe.toUpperCase()}) on the same asset`,
        suggestedByRule: "same-cwe-same-asset",
      });
    }
    if (candidate.hypothesisId && other.hypothesisId && candidate.hypothesisId === other.hypothesisId) {
      push({
        fromFindingId: candidate.id, toFindingId: other.id, type: "related-to", confidence: 0.6,
        rationale: `both recorded against hypothesis ${candidate.hypothesisId}`,
        suggestedByRule: "shared-hypothesis",
      });
    }
    const otherTags = new Set((other.tags ?? []).map((t) => t.toLowerCase().trim()).filter(Boolean));
    const sharedTags = [...candTags].filter((t) => otherTags.has(t));
    const sameComponentStr = Boolean(candidate.component && other.component
      && normText(candidate.component) === normText(other.component));
    const sameComponentId = Boolean(candidate.componentId && other.componentId
      && normText(candidate.componentId) === normText(other.componentId));
    if (sharedTags.length && (sameComponentStr || sameComponentId)) {
      push({
        fromFindingId: candidate.id, toFindingId: other.id, type: "related-to", confidence: 0.5,
        rationale: `shared tag(s) ${sharedTags.join(", ")} on component ${candidate.component ?? candidate.componentId}`,
        suggestedByRule: "shared-tag-component",
      });
    } else if (sameComponentId) {
      push({
        fromFindingId: candidate.id, toFindingId: other.id, type: "related-to", confidence: 0.5,
        rationale: `both recorded against Application Map component ${candidate.componentId}`,
        suggestedByRule: "same-component-id",
      });
    }
    if (candidate.endpoint && other.endpoint && normText(candidate.endpoint) === normText(other.endpoint)) {
      const overlap = [...candTokens].filter((t) => titleTokens(other.title ?? "").has(t));
      if (overlap.length >= 2) {
        push({
          fromFindingId: candidate.id, toFindingId: other.id, type: "related-to", confidence: 0.45,
          rationale: `same endpoint ${candidate.endpoint} with overlapping title terms (${overlap.slice(0, 3).join(", ")})`,
          suggestedByRule: "same-endpoint-title-overlap",
        });
      }
    }
  }
  return [...out.values()].sort((a, b) => b.confidence - a.confidence
    || `${a.fromFindingId}${a.type}${a.toFindingId}`.localeCompare(`${b.fromFindingId}${b.type}${b.toFindingId}`));
}

export function suggestAllLinks(findings: Finding[], existingLinks: FindingLink[] = []): SuggestedLink[] {
  const merged = new Map<string, SuggestedLink>();
  for (const f of findings) {
    for (const s of suggestLinksFor(f, findings, existingLinks)) {
      const key = `${s.fromFindingId}|${s.toFindingId}|${s.type}`;
      const prev = merged.get(key);
      if (!prev || s.confidence > prev.confidence) merged.set(key, s);
    }
  }
  return [...merged.values()].sort((a, b) => b.confidence - a.confidence);
}
