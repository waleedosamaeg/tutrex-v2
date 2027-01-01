import { isIPv4, isIPv6 } from "node:net";
import { domainToASCII } from "node:url";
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

/**
 * Strict canonical IPv4 policy (see docs/SECURITY_AND_SCOPE.md):
 * exactly four decimal octets, 0-255, no leading zeros (except "0" itself),
 * no hex/octal/integer/short forms. Cross-checked with node:net isIPv4 so
 * acceptance never depends on a hand-rolled tautology.
 */
export function isIpv4(s: string): boolean {
  if (!isIPv4(s)) return false;
  const parts = s.split(".");
  if (parts.length !== 4) return false;
  return parts.every((p) => /^(0|[1-9]\d{0,2})$/.test(p) && Number(p) <= 255);
}

export function ipv4ToBigInt(s: string): bigint {
  return s.split(".").reduce((acc, p) => (acc << 8n) | BigInt(Number(p)), 0n);
}

export function expandIpv6(s: string): bigint | null {
  const str = s.trim().toLowerCase();
  // node:net isIPv6 is the gatekeeper: it rejects zone identifiers (%eth0),
  // ":::", overlong/undersized group lists, and bad embedded IPv4 tails.
  if (!str || str.includes("%") || !isIPv6(str)) return null;
  if (str.includes(".")) {
    // IPv4-embedded tail, e.g. ::ffff:192.0.2.1 — replace the dotted tail
    // with its two hex groups, preserving any "::" compression in the head.
    const idx = str.lastIndexOf(":");
    if (idx < 0) return null;
    const v4 = str.slice(idx + 1);
    if (!isIpv4(v4)) return null;
    const v = ipv4ToBigInt(v4);
    const head = str.slice(0, idx);
    const joined = `${head}:${((v >> 16n) & 0xffffn).toString(16)}:${(v & 0xffffn).toString(16)}`;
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

export interface ParsedIp {
  value: bigint;
  bits: number;
  family: 4 | 6;
}

/** IPv4-mapped IPv6 (::ffff:a.b.c.d) is the same address as the IPv4 form. */
export function canonicalIp(p: ParsedIp): ParsedIp {
  if (p.family === 6 && (p.value >> 32n) === 0xffffn) {
    return { value: p.value & 0xffffffffn, bits: 32, family: 4 };
  }
  return p;
}

/** RFC 5952-style compressed IPv6 text form for a 128-bit value. */
export function ipv6ToString(value: bigint): string {
  const groups: number[] = [];
  for (let i = 7; i >= 0; i--) groups.push(Number((value >> BigInt(i * 16)) & 0xffffn));
  let bestStart = -1;
  let bestLen = 0;
  for (let i = 0; i < 8;) {
    if (groups[i] !== 0) { i++; continue; }
    let j = i;
    while (j < 8 && groups[j] === 0) j++;
    if (j - i > bestLen) { bestStart = i; bestLen = j - i; }
    i = j;
  }
  const hex = (n: number) => n.toString(16);
  if (bestLen < 2) return groups.map(hex).join(":");
  const left = groups.slice(0, bestStart).map(hex).join(":");
  const right = groups.slice(bestStart + bestLen).map(hex).join(":");
  return `${left}::${right}`;
}

/** One canonical text representation per address, used for every normalized form. */
export function canonicalIpString(p: ParsedIp): string {
  const c = canonicalIp(p);
  if (c.family === 4) {
    return [24, 16, 8, 0].map((shift) => String(Number((c.value >> BigInt(shift)) & 0xffn))).join(".");
  }
  return ipv6ToString(c.value);
}

export function parseCidr(s: string): { network: bigint; prefix: number; bits: number; family: 4 | 6 } | null {
  const parts = s.split("/");
  if (parts.length !== 2) return null;
  const parsed = ipToBigInt(parts[0].trim());
  if (!parsed) return null;
  // Strict prefix: decimal digits only, no sign/hex/decimal-point/leading zeros.
  if (!/^(0|[1-9]\d*)$/.test(parts[1])) return null;
  let prefix = Number(parts[1]);
  let eff: ParsedIp = parsed;
  // A mapped CIDR at/inside the ::ffff:0:0/96 block is its IPv4 CIDR.
  if (parsed.family === 6 && (parsed.value >> 32n) === 0xffffn && prefix >= 96) {
    eff = { value: parsed.value & 0xffffffffn, bits: 32, family: 4 };
    prefix -= 96;
  }
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > eff.bits) return null;
  const mask = prefix === 0 ? 0n : ((1n << BigInt(eff.bits)) - 1n) ^ ((1n << BigInt(eff.bits - prefix)) - 1n);
  return { network: eff.value & mask, prefix, bits: eff.bits, family: eff.family };
}

function normalizeDomain(host: string): string {
  return host.trim().toLowerCase().replace(/\.$/, "").replace(/:\d+$/, "");
}

/**
 * True when every label looks like an IPv4 number in *some* notation
 * (decimal, octal-looking, hex, integer, or short form). Such hosts are
 * attempted IPs, never domains: WHATWG URL parsers and inet_aton-style
 * resolvers silently reinterpret them, so accepting them as hostnames
 * would let scope checks and real connections disagree.
 */
function looksLikeIpv4Attempt(host: string): boolean {
  if (!host) return false;
  return host.split(".").every((l) => /^(0[xX][0-9a-fA-F]+|\d+)$/.test(l));
}

/** IDNA/punycode + case + trailing-dot normalization for domain hosts. */
function normalizeHostName(host: string): string | null {
  let ascii: string;
  try { ascii = domainToASCII(host.trim()); } catch { return null; }
  if (!ascii) return null;
  return ascii.toLowerCase().replace(/\.$/, "");
}

/** Classify one host token (no scheme/path): IP literal or domain. Throws when invalid. */
function classifyHost(rawHost: string, rawForError: string): ClassifiedTarget {
  const invalid = () => new TutrexError(`invalid target "${rawForError}"`, "E_VALIDATION");
  let host = rawHost.trim().toLowerCase();
  if (!host) throw invalid();
  // Bracketed IPv6 literal, optionally with :port after the bracket.
  if (host.startsWith("[")) {
    const end = host.indexOf("]");
    if (end < 0) throw invalid();
    const rest = host.slice(end + 1);
    if (rest !== "" && !/^:\d+$/.test(rest)) throw invalid();
    const parsed = ipToBigInt(host.slice(1, end).trim());
    if (!parsed || parsed.family !== 6) throw invalid();
    const normalized = canonicalIpString(parsed);
    return { kind: "ip", normalized, host: null, ip: normalized };
  }
  host = host.replace(/\.$/, "");
  // Bare host:port (a single colon; real IPv6 literals have several).
  if ((host.match(/:/g) ?? []).length === 1 && /:\d+$/.test(host)) {
    host = host.replace(/:\d+$/, "");
  }
  const parsed = ipToBigInt(host);
  if (parsed) {
    const normalized = canonicalIpString(parsed);
    return { kind: "ip", normalized, host: null, ip: normalized };
  }
  if (looksLikeIpv4Attempt(host)) throw invalid();
  const ascii = normalizeHostName(host);
  if (!ascii || looksLikeIpv4Attempt(ascii) || !DOMAIN_RE.test(ascii)) throw invalid();
  return { kind: "exact", normalized: ascii, host: ascii, ip: null };
}

/**
 * Raw authority host of a URL string, before any URL-parser normalization.
 * Used to reject noncanonical IP hosts (http://0177.0.0.1/) whose WHATWG
 * normalized hostname (127.0.0.1) must not retroactively bless the input.
 */
function extractRawUrlHost(t: string): string | null {
  const m = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/(.*)$/.exec(t);
  if (!m) return null;
  let authority = m[1].split(/[/?#\\]/)[0];
  const at = authority.lastIndexOf("@");
  if (at >= 0) authority = authority.slice(at + 1);
  if (authority.startsWith("[")) {
    const end = authority.indexOf("]");
    return end >= 0 ? authority.slice(1, end) : authority;
  }
  let host = authority;
  const colon = authority.lastIndexOf(":");
  if (colon >= 0 && /^\d+$/.test(authority.slice(colon + 1))) host = authority.slice(0, colon);
  try { host = decodeURIComponent(host); } catch { /* keep the raw text */ }
  return host;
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
  if (t.includes("://")) {
    // URL form: both the raw authority host and the URL-normalized hostname
    // must pass the same strict host policy.
    let u: URL;
    try { u = new URL(t); } catch { throw new TutrexError(`invalid target "${raw}"`, "E_VALIDATION"); }
    const rawHost = extractRawUrlHost(t);
    if (rawHost !== null && rawHost !== "") classifyHost(rawHost, raw);
    return classifyHost(u.hostname, raw);
  }
  if (t.includes("/")) {
    const cidr = parseCidr(t);
    if (!cidr) throw new TutrexError(`invalid target "${raw}"`, "E_VALIDATION");
    const addrRaw = ipToBigInt(t.split("/")[0].trim());
    if (!addrRaw) throw new TutrexError(`invalid target "${raw}"`, "E_VALIDATION");
    // Keep the v6 text form when the CIDR was not converted to v4 (prefix < 96).
    const addrCanon = addrRaw.family === 6 && cidr.family === 6 ? ipv6ToString(addrRaw.value) : canonicalIpString(addrRaw);
    return { kind: "cidr", normalized: `${addrCanon}/${cidr.prefix}`, host: null, ip: addrCanon };
  }
  const low = t.toLowerCase();
  if (low.startsWith("*.")) {
    const host = normalizeHostName(normalizeDomain(low.slice(2)));
    if (!host || looksLikeIpv4Attempt(host) || !DOMAIN_RE.test(host)) {
      throw new TutrexError(`invalid wildcard target "${raw}"`, "E_VALIDATION");
    }
    return { kind: "subdomains", normalized: host, host, ip: null };
  }
  return classifyHost(t, raw);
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
  const kind = c.kind;
  const typeRaw = optString(rec.type);
  if (typeRaw !== undefined && !["exact", "subdomains", "ip", "cidr"].includes(typeRaw)) {
    throw new TutrexError(`${path}.type must be exact|subdomains|ip|cidr`, "E_VALIDATION");
  }
  // An explicit type that disagrees with the classified target would change
  // what the rule matches; reject it instead of silently widening/narrowing.
  if (typeRaw !== undefined && typeRaw !== kind) {
    throw new TutrexError(`${path}.type "${typeRaw}" does not match classified target kind "${kind}" for "${target}"`, "E_VALIDATION");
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
    const ipRaw = ipToBigInt(classified.ip);
    if (!cidr || !ipRaw) return false;
    // Compare in the CIDR's family, and also via the IPv4-mapped equivalent
    // so ::/95-style v6 ranges and plain v4 ranges cannot disagree about
    // a mapped address (e.g. ::ffff:127.0.0.1 vs 127.0.0.1).
    const candidates: ParsedIp[] = [ipRaw];
    if (ipRaw.family === 4) candidates.push({ value: (0xffffn << 32n) | ipRaw.value, bits: 128, family: 6 });
    const canon = canonicalIp(ipRaw);
    if (canon.family !== ipRaw.family) candidates.push(canon);
    const mask = cidr.prefix === 0 ? 0n : ((1n << BigInt(cidr.bits)) - 1n) ^ ((1n << BigInt(cidr.bits - cidr.prefix)) - 1n);
    return candidates.some((ip) => ip.family === cidr.family && (ip.value & mask) === cidr.network);
  }
  if (rule.kind === "ip") {
    if (classified.kind !== "ip" || classified.ip === null) return false;
    const a = ipToBigInt(classified.ip);
    const b = ipToBigInt(rule.normalized);
    if (!a || !b) return false;
    const ca = canonicalIp(a);
    const cb = canonicalIp(b);
    return ca.family === cb.family && ca.value === cb.value;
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
