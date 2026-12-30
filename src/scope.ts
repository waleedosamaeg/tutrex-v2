import { TutrexError, asArray, asRecord, optString } from "./errors.js";
import { parseYaml } from "./yamlio.js";

export type AuthorizationStatus = "pending" | "granted" | "revoked";
export type RuleKind = "exact" | "subdomains" | "ip" | "cidr";

export interface ScopeRule {
  target: string;
  normalized: string;
  kind: RuleKind;
  note?: string;
}

export interface ScopeConfig {
  project: { id: string; name: string };
  authorization: {
    status: AuthorizationStatus;
    declaration: string;
    authorizedBy?: string;
    grantedAt?: string;
    reference?: string;
  };
  authorized: ScopeRule[];
  excluded: ScopeRule[];
  pending: ScopeRule[];
  restrictedOperations: string[];
  limits: {
    maxRequestsPerMinute?: number;
    maxConcurrentSessions?: number;
    requestBudgetPerTask?: number;
  };
  /** Raw sha256 of the source file, filled in by the loader. */
  sourceHash?: string;
}

export interface ScopeCheck {
  target: string;
  host: string | null;
  ip: string | null;
  isIp: boolean;
  authorized: boolean;
  reason: string;
  matchedAuthorized?: string;
  matchedExcluded?: string;
  authorizationStatus: AuthorizationStatus;
}

const DOMAIN_RE = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function isIpv4(s: string): boolean {
  const parts = s.split(".");
  if (parts.length !== 4) return false;
  return parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255 && String(Number(p)) === String(Number(p)));
}

export function ipv4ToBigInt(s: string): bigint {
  return s.split(".").reduce((acc, p) => (acc << 8n) | BigInt(Number(p)), 0n);
}

export function expandIpv6(s: string): bigint | null {
  const str = s.trim().toLowerCase();
  if (str.includes(".")) {
    // IPv4-embedded tail, e.g. ::ffff:192.0.2.1
    const idx = str.lastIndexOf(":");
    if (idx < 0) return null;
    const v4 = str.slice(idx + 1);
    if (!isIpv4(v4)) return null;
    const v = ipv4ToBigInt(v4);
    const head = str.slice(0, idx).replace(/:$/, "");
    const groups = head === "" || head === "::" ? [] : head.split(":").filter((g) => g.length > 0);
    const expanded = [...groups, ((v >> 16n) & 0xffffn).toString(16), (v & 0xffffn).toString(16)];
    const joined = expanded.join(":");
    return expandIpv6(joined);
  }
  const halves = str.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] === "" ? [] : halves[0].split(":");
  const right = halves.length === 2 ? (halves[1] === "" ? [] : halves[1].split(":")) : [];
  if (halves.length === 1 && left.length !== 8) return null;
  if (left.length + right.length > 8) return null;
  const missing = 8 - (left.length + right.length);
  const groups = [...left, ...Array(missing).fill("0"), ...right];
  let val = 0n;
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    val = (val << 16n) | BigInt(parseInt(g, 16));
  }
  return val;
}

export function ipToBigInt(s: string): { value: bigint; bits: number; family: 4 | 6 } | null {
  if (isIpv4(s)) return { value: ipv4ToBigInt(s), bits: 32, family: 4 };
  const v6 = expandIpv6(s);
  if (v6 !== null) return { value: v6, bits: 128, family: 6 };
  return null;
}

export function parseCidr(s: string): { network: bigint; prefix: number; bits: number; family: 4 | 6 } | null {
  const [ip, prefixRaw, ...rest] = s.split("/");
  if (rest.length > 0 || prefixRaw === undefined) return null;
  const parsed = ipToBigInt(ip.trim());
  if (!parsed) return null;
  const prefix = Number(prefixRaw);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > parsed.bits) return null;
  const mask = prefix === 0 ? 0n : ((1n << BigInt(parsed.bits)) - 1n) ^ ((1n << BigInt(parsed.bits - prefix)) - 1n);
  return { network: parsed.value & mask, prefix, bits: parsed.bits, family: parsed.family };
}

function normalizeDomain(host: string): string {
  return host.trim().toLowerCase().replace(/\.$/, "").replace(/:\d+$/, "");
}

export interface ClassifiedTarget {
  kind: RuleKind;
  normalized: string;
  host: string | null;
  ip: string | null;
}

/** Classify a rule target or a candidate target (domain / *.domain / URL / IP / CIDR). */
export function classifyTarget(raw: string): ClassifiedTarget {
  const t = raw.trim();
  if (!t) throw new TutrexError("empty target", "E_VALIDATION");
  if (t.includes("/")) {
    const cidr = parseCidr(t);
    if (cidr) return { kind: "cidr", normalized: t.toLowerCase(), host: null, ip: t.split("/")[0] };
    // URL form
    try {
      const u = new URL(t);
      const host = normalizeDomain(u.hostname);
      const ip = ipToBigInt(host);
      if (ip) return { kind: "ip", normalized: host, host: null, ip: host };
      if (DOMAIN_RE.test(host)) return { kind: "exact", normalized: host, host, ip: null };
      throw new TutrexError(`invalid target "${raw}"`, "E_VALIDATION");
    } catch (e) {
      if (e instanceof TutrexError) throw e;
      throw new TutrexError(`invalid target "${raw}"`, "E_VALIDATION");
    }
  }
  const low = t.toLowerCase();
  if (low.startsWith("*.")) {
    const host = normalizeDomain(low.slice(2));
    if (DOMAIN_RE.test(host)) return { kind: "subdomains", normalized: host, host, ip: null };
    throw new TutrexError(`invalid wildcard target "${raw}"`, "E_VALIDATION");
  }
  const ip = ipToBigInt(low);
  if (ip) return { kind: "ip", normalized: low, host: null, ip: low };
  const host = normalizeDomain(low);
  if (DOMAIN_RE.test(host)) return { kind: "exact", normalized: host, host, ip: null };
  throw new TutrexError(`invalid target "${raw}"`, "E_VALIDATION");
}

function parseRule(entry: unknown, path: string): ScopeRule {
  if (typeof entry === "string") {
    let c: ClassifiedTarget;
    try { c = classifyTarget(entry); } catch { throw new TutrexError(`${path}: invalid target "${entry}"`, "E_VALIDATION"); }
    return { target: entry, normalized: c.normalized, kind: c.kind };
  }
  const rec = asRecord(entry, path);
  const target = optString(rec.target) ?? (() => { throw new TutrexError(`${path}.target is required`, "E_VALIDATION"); })();
  let c: ClassifiedTarget;
  try { c = classifyTarget(target); } catch { throw new TutrexError(`${path}: invalid target "${target}"`, "E_VALIDATION"); }
  let kind = c.kind;
  const typeRaw = optString(rec.type);
  if (typeRaw === "subdomains") kind = "subdomains";
  else if (typeRaw === "exact") kind = "exact";
  else if (typeRaw === "ip") kind = "ip";
  else if (typeRaw === "cidr") kind = "cidr";
  else if (typeRaw !== undefined && !["exact", "subdomains", "ip", "cidr"].includes(typeRaw)) {
    throw new TutrexError(`${path}.type must be exact|subdomains|ip|cidr`, "E_VALIDATION");
  }
  return { target, normalized: c.normalized, kind, note: optString(rec.note) };
}

function parseRules(value: unknown, path: string): ScopeRule[] {
  if (value === undefined || value === null) return [];
  return asArray(value, path).map((e, i) => parseRule(e, `${path}[${i}]`));
}

export function parseScope(text: string): ScopeConfig {
  const raw = asRecord(parseYaml<unknown>(text, "scope.yaml"), "scope.yaml");
  const project = asRecord(raw.project ?? {}, "scope.project");
  const auth = asRecord(raw.authorization ?? {}, "scope.authorization");
  const statusRaw = optString(auth.status) ?? "pending";
  if (!["pending", "granted", "revoked"].includes(statusRaw)) {
    throw new TutrexError(`scope.authorization.status must be pending|granted|revoked`, "E_VALIDATION");
  }
  const limitsRaw = isRecordFrom(raw.limits);
  const numOrUndef = (k: string): number | undefined => {
    const v = limitsRaw?.[k];
    return typeof v === "number" && Number.isFinite(v) ? v : undefined;
  };
  return {
    project: {
      id: optString(project.id) ?? "unknown",
      name: optString(project.name) ?? "unknown",
    },
    authorization: {
      status: statusRaw as AuthorizationStatus,
      declaration: optString(auth.declaration) ?? "",
      authorizedBy: optString(auth.authorizedBy),
      grantedAt: optString(auth.grantedAt),
      reference: optString(auth.reference),
    },
    authorized: parseRules(raw.authorized, "scope.authorized"),
    excluded: parseRules(raw.excluded, "scope.excluded"),
    pending: parseRules(raw.pending, "scope.pending"),
    restrictedOperations: Array.isArray(raw.restrictedOperations)
      ? raw.restrictedOperations.filter((x): x is string => typeof x === "string")
      : [],
    limits: {
      maxRequestsPerMinute: numOrUndef("maxRequestsPerMinute"),
      maxConcurrentSessions: numOrUndef("maxConcurrentSessions"),
      requestBudgetPerTask: numOrUndef("requestBudgetPerTask"),
    },
  };
}

function isRecordFrom(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

export function validateScope(scope: ScopeConfig): string[] {
  const problems: string[] = [];
  if (scope.authorization.status === "granted" && !scope.authorization.declaration) {
    problems.push("authorization is granted but declaration is empty");
  }
  if (scope.authorization.status === "granted" && scope.authorized.length === 0) {
    problems.push("authorization is granted but authorized scope is empty");
  }
  const authorizedSet = new Set(scope.authorized.map((r) => `${r.kind}:${r.normalized}`));
  for (const ex of scope.excluded) {
    if (authorizedSet.has(`${ex.kind}:${ex.normalized}`)) {
      problems.push(`target "${ex.target}" is both authorized and excluded (excluded wins)`);
    }
  }
  return problems;
}

function ruleMatches(rule: ScopeRule, classified: ClassifiedTarget): boolean {
  if (rule.kind === "cidr") {
    if (classified.kind !== "ip" || !classified.ip) return false;
    const cidr = parseCidr(rule.target.includes("/") ? rule.target : rule.normalized);
    const ip = ipToBigInt(classified.ip);
    if (!cidr || !ip || cidr.family !== ip.family) return false;
    const mask = cidr.prefix === 0 ? 0n : ((1n << BigInt(cidr.bits)) - 1n) ^ ((1n << BigInt(cidr.bits - cidr.prefix)) - 1n);
    return (ip.value & mask) === cidr.network;
  }
  if (rule.kind === "ip") {
    return classified.kind === "ip" && classified.ip !== null &&
      ipToBigInt(classified.ip) !== null && ipToBigInt(rule.normalized) !== null &&
      ipToBigInt(classified.ip)!.value === ipToBigInt(rule.normalized)!.value &&
      ipToBigInt(classified.ip)!.family === ipToBigInt(rule.normalized)!.family;
  }
  if (classified.kind === "cidr") return false;
  const host = classified.host;
  if (!host) return false;
  if (rule.kind === "exact") return host === rule.normalized;
  if (rule.kind === "subdomains") return host !== rule.normalized && host.endsWith("." + rule.normalized);
  return false;
}

/**
 * Authorized only when: project authorization is granted, the target matches an
 * authorized rule, and it does not match any excluded rule. Excluded always wins.
 * Public accessibility never implies authorization.
 */
export function checkScope(scope: ScopeConfig, targetRaw: string): ScopeCheck {
  let classified: ClassifiedTarget;
  try {
    classified = classifyTarget(targetRaw);
  } catch {
    return {
      target: targetRaw, host: null, ip: null, isIp: false, authorized: false,
      reason: `invalid target "${targetRaw}"`, authorizationStatus: scope.authorization.status,
    };
  }
  const host = classified.host;
  const ip = classified.ip;
  const isIp = classified.kind === "ip" || classified.kind === "cidr";
  const matchedExcluded = scope.excluded.find((r) => ruleMatches(r, classified));
  const matchedAuthorized = scope.authorized.find((r) => ruleMatches(r, classified));
  if (matchedExcluded) {
    return { target: targetRaw, host, ip, isIp, authorized: false, matchedExcluded: matchedExcluded.target, matchedAuthorized: matchedAuthorized?.target, reason: `excluded by rule "${matchedExcluded.target}"`, authorizationStatus: scope.authorization.status };
  }
  if (!matchedAuthorized) {
    return { target: targetRaw, host, ip, isIp, authorized: false, reason: "no authorized rule matches this target", authorizationStatus: scope.authorization.status };
  }
  if (scope.authorization.status !== "granted") {
    return { target: targetRaw, host, ip, isIp, authorized: false, matchedAuthorized: matchedAuthorized.target, reason: `project authorization is "${scope.authorization.status}", not "granted"`, authorizationStatus: scope.authorization.status };
  }
  return { target: targetRaw, host, ip, isIp, authorized: true, matchedAuthorized: matchedAuthorized.target, reason: "authorized by scope", authorizationStatus: scope.authorization.status };
}

export function serializeScope(scope: ScopeConfig): Record<string, unknown> {
  const ruleOut = (r: ScopeRule): unknown =>
    r.kind === "exact" && r.target === r.normalized && !r.note
      ? r.target
      : { target: r.target, type: r.kind, ...(r.note ? { note: r.note } : {}) };
  return {
    schemaVersion: 1,
    project: scope.project,
    authorization: {
      status: scope.authorization.status,
      declaration: scope.authorization.declaration,
      ...(scope.authorization.authorizedBy ? { authorizedBy: scope.authorization.authorizedBy } : {}),
      ...(scope.authorization.grantedAt ? { grantedAt: scope.authorization.grantedAt } : {}),
      ...(scope.authorization.reference ? { reference: scope.authorization.reference } : {}),
    },
    authorized: scope.authorized.map(ruleOut),
    excluded: scope.excluded.map(ruleOut),
    pending: scope.pending.map(ruleOut),
    restrictedOperations: scope.restrictedOperations,
    limits: scope.limits,
  };
}
