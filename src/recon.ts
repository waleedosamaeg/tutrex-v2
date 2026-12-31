import { classifyTarget } from "./scope.js";

/**
 * Deterministic recon-output parsing (CAPABILITY_LAYER.md 11.1).
 * Pure functions only: same input text always yields the same observations,
 * so every session/model ingests tool output identically instead of
 * re-interpreting raw text freehand. Validated values are hostnames, IPs,
 * or URLs; anything else is dropped by the parser (counted as noise by the
 * caller), never asserted as a fact.
 */

export type ObservationKind = "host" | "url" | "ip";
export type ObservationClassification =
  | "candidate-new"
  | "already-known"
  | "wildcard-artefact"
  | "shared-infrastructure"
  | "likely-noise";

export interface ParsedObservation {
  value: string;
  kind: ObservationKind;
  /** Lowercased hostname/IP the value belongs to (for dedupe/known checks). */
  hostKey?: string;
  meta?: Record<string, string | number>;
}

export interface ParseResult {
  observations: ParsedObservation[];
  unparsed: boolean;
  format: string;
  notes: string[];
}

export const QUESTION_TTL_DAYS: Record<string, number> = {
  "unknown-subdomains": 30,
  "cert-names": 30,
  "historical-urls": 30,
  "web-tech": 7,
  "ports-services": 7,
  "js-routes": 7,
  "api-surfaces": 7,
  "content-discovery": 7,
};

export function ttlDaysForQuestion(question: string): number {
  return QUESTION_TTL_DAYS[question] ?? 7;
}

const SOURCE_QUESTIONS: Record<string, string> = {
  subfinder: "unknown-subdomains",
  crtsh: "cert-names",
  dnsx: "unknown-subdomains",
  httpx: "web-tech",
  katana: "js-routes",
  ffuf: "content-discovery",
  nmap: "ports-services",
  wayback: "historical-urls",
  shodan: "ports-services",
  censys: "ports-services",
  urlscan: "historical-urls",
  browser: "js-routes",
  js: "js-routes",
};

export function normalizeSourceId(raw: string): string {
  const s = raw.toLowerCase().trim();
  if (s === "crt.sh") return "crtsh";
  if (s === "wayback-cdx" || s === "wayback") return "wayback";
  if (s === "javascript" || s === "js-endpoints") return "js";
  if (s === "har") return "browser";
  return s;
}

export function defaultQuestionForSource(raw: string): string {
  return SOURCE_QUESTIONS[normalizeSourceId(raw)] ?? "unknown-subdomains";
}

function cleanHost(raw: string): string | null {
  const v = raw.trim().toLowerCase().replace(/\.$/, "");
  if (!v || v.includes("/") || v.includes(" ") || v.includes("*")) return null;
  try {
    const c = classifyTarget(v);
    // Recon candidates must be FQDNs or IPs; a bare single label from a
    // text line ("not a host!!" -> "not") is noise, not a hostname.
    if (c.kind === "exact" && c.host && c.host.includes(".")) return c.host;
    if (c.kind === "ip" && c.ip) return c.ip;
    return null;
  } catch {
    return null;
  }
}

function hostObservation(raw: string, meta?: Record<string, string | number>): ParsedObservation | null {
  const wildcard = raw.trim().startsWith("*.");
  const host = cleanHost(wildcard ? raw.trim().slice(2) : raw);
  if (!host) return null;
  const isIp = /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(":");
  return { value: wildcard ? `*.${host}` : host, kind: isIp ? "ip" : "host", hostKey: host, ...(meta ? { meta } : {}) };
}

function urlObservation(raw: string, meta?: Record<string, string | number>): ParsedObservation | null {
  const v = raw.trim();
  try {
    const u = new URL(v);
    if (!["http:", "https:", "ws:", "wss:", "ftp:"].includes(u.protocol)) return null;
    const host = cleanHost(u.hostname);
    if (!host) return null;
    return { value: v, kind: "url", hostKey: host, ...(meta ? { meta } : {}) };
  } catch {
    return null;
  }
}

function anyObservation(raw: string, meta?: Record<string, string | number>): ParsedObservation | null {
  const v = raw.trim();
  if (v.includes("://")) return urlObservation(v, meta);
  return hostObservation(v, meta);
}

function parseLines(text: string, format: string): ParseResult {
  const observations: ParsedObservation[] = [];
  for (const line of text.split(/\r?\n/)) {
    const first = line.trim().split(/[\s,]/)[0] ?? "";
    if (!first || first.startsWith("#")) continue;
    const obs = anyObservation(first);
    if (obs) observations.push(obs);
  }
  return { observations, unparsed: false, format, notes: [] };
}

function parseHttpx(text: string): ParseResult {
  const observations: ParsedObservation[] = [];
  const notes: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    if (!t.startsWith("{")) {
      const obs = anyObservation(t.split(/[\s,]/)[0] ?? "");
      if (obs) observations.push(obs);
      continue;
    }
    try {
      const rec = JSON.parse(t) as Record<string, unknown>;
      const url = typeof rec.url === "string" ? rec.url : typeof rec.input === "string" ? rec.input : null;
      const host = typeof rec.host === "string" ? rec.host : null;
      const meta: Record<string, string | number> = {};
      if (typeof rec.status_code === "number") meta.status = rec.status_code;
      if (Array.isArray(rec.tech) && rec.tech.length) meta.tech = rec.tech.filter((x): x is string => typeof x === "string").join(",");
      const obs = url ? urlObservation(url, meta) : host ? hostObservation(host, meta) : null;
      if (obs) observations.push(obs);
      else notes.push("httpx line without usable url/host");
    } catch { notes.push("malformed httpx JSONL line"); }
  }
  return { observations, unparsed: false, format: "httpx-jsonl", notes };
}

function parseKatana(text: string): ParseResult {
  const trimmed = text.trim();
  if (trimmed.startsWith("{") || trimmed.split(/\r?\n/).some((l) => l.trim().startsWith("{"))) {
    const observations: ParsedObservation[] = [];
    for (const line of text.split(/\r?\n/)) {
      const t = line.trim();
      if (!t.startsWith("{")) continue;
      try {
        const rec = JSON.parse(t) as Record<string, unknown>;
        const url = typeof rec.url === "string" ? rec.url : typeof rec.endpoint === "string" ? rec.endpoint : null;
        const obs = url ? urlObservation(url) : null;
        if (obs) observations.push(obs);
      } catch { /* malformed katana line: dropped, counted by caller via total lines */ }
    }
    return { observations, unparsed: false, format: "katana-jsonl", notes: [] };
  }
  return { ...parseLines(text, "katana-text"), format: "katana-text" };
}

function parseFfuf(text: string): ParseResult {
  try {
    const rec = JSON.parse(text) as { results?: Array<Record<string, unknown>> };
    if (!Array.isArray(rec.results)) return { observations: [], unparsed: true, format: "ffuf-json", notes: ["ffuf JSON without results array"] };
    const observations: ParsedObservation[] = [];
    for (const r of rec.results) {
      const url = typeof r.url === "string" ? r.url : null;
      if (!url) continue;
      const meta: Record<string, string | number> = {};
      if (typeof r.status === "number") meta.status = r.status;
      if (typeof r.length === "number") meta.length = r.length;
      const obs = urlObservation(url, meta);
      if (obs) observations.push(obs);
    }
    return { observations, unparsed: false, format: "ffuf-json", notes: [] };
  } catch {
    return { observations: [], unparsed: true, format: "ffuf-json", notes: ["ffuf output is not valid JSON"] };
  }
}

function parseNmapXml(text: string): ParseResult {
  const observations: ParsedObservation[] = [];
  const seen = new Set<string>();
  const add = (raw: string) => {
    const obs = hostObservation(raw);
    if (!obs) return;
    if (obs.value === "127.0.0.1" || obs.value === "::1") return;
    const key = `${obs.kind}:${obs.value}`;
    if (seen.has(key)) return;
    seen.add(key);
    observations.push(obs);
  };
  for (const m of text.matchAll(/<hostname name="([^"]+)"/g)) add(m[1]);
  for (const m of text.matchAll(/<address addr="([^"]+)"/g)) add(m[1]);
  const ports = (text.match(/<port /g) ?? []).length;
  return { observations, unparsed: observations.length === 0, format: "nmap-xml", notes: [`ports-seen:${ports}`] };
}

function parseCrtsh(text: string): ParseResult {
  const observations: ParsedObservation[] = [];
  try {
    const arr = JSON.parse(text) as Array<Record<string, unknown>>;
    if (Array.isArray(arr)) {
      for (const rec of arr) {
        const nv = typeof rec.name_value === "string" ? rec.name_value : typeof rec.common_name === "string" ? rec.common_name : "";
        for (const part of nv.split(/\r?\n/)) {
          const obs = hostObservation(part.trim());
          if (obs) observations.push(obs);
        }
      }
      return { observations, unparsed: false, format: "crtsh-json", notes: [] };
    }
  } catch { /* fall through to line parsing */ }
  return { ...parseLines(text, "crtsh-text"), format: "crtsh-text" };
}

function parseWayback(text: string): ParseResult {
  const trimmed = text.trim();
  const observations: ParsedObservation[] = [];
  if (trimmed.startsWith("[")) {
    try {
      const arr = JSON.parse(trimmed) as unknown[];
      for (const row of arr) {
        let url: string | null = null;
        if (Array.isArray(row)) {
          const strs = row.filter((x): x is string => typeof x === "string");
          url = [...strs].reverse().find((s) => s.includes("://")) ?? null;
        } else if (row && typeof row === "object") {
          const rec = row as Record<string, unknown>;
          url = typeof rec.url === "string" ? rec.url : typeof rec.original === "string" ? rec.original : null;
        }
        const obs = url ? urlObservation(url) : null;
        if (obs) observations.push(obs);
      }
      return { observations, unparsed: false, format: "wayback-cdx-json", notes: [] };
    } catch { /* fall through */ }
  }
  for (const line of text.split(/\r?\n/)) {
    const fields = line.trim().split(/\s+/).filter(Boolean);
    const url = [...fields].reverse().find((f) => f.includes("://"));
    const obs = url ? urlObservation(url) : null;
    if (obs) observations.push(obs);
    else if (fields.length === 1) {
      const h = anyObservation(fields[0]);
      if (h) observations.push(h);
    }
  }
  return { observations, unparsed: false, format: "wayback-cdx-text", notes: [] };
}

function parseShodan(text: string): ParseResult {
  try {
    const rec = JSON.parse(text) as { matches?: Array<Record<string, unknown>>; ip_str?: string; hostnames?: unknown };
    const matches = Array.isArray(rec.matches) ? rec.matches : [rec];
    const observations: ParsedObservation[] = [];
    for (const m of matches) {
      if (typeof m.ip_str === "string") {
        const obs = hostObservation(m.ip_str);
        if (obs) observations.push(obs);
      }
      if (Array.isArray(m.hostnames)) {
        for (const h of m.hostnames) {
          if (typeof h !== "string") continue;
          const obs = hostObservation(h);
          if (obs) observations.push(obs);
        }
      }
    }
    return { observations, unparsed: observations.length === 0, format: "shodan-json", notes: [] };
  } catch {
    return { observations: [], unparsed: true, format: "shodan-json", notes: ["shodan output is not valid JSON"] };
  }
}

function parseCensys(text: string): ParseResult {
  try {
    const rec = JSON.parse(text) as { hits?: Array<Record<string, unknown>>; result?: { hits?: Array<Record<string, unknown>> } };
    const hits = rec.hits ?? rec.result?.hits ?? [];
    const observations: ParsedObservation[] = [];
    for (const h of hits) {
      if (typeof h.ip === "string") {
        const obs = hostObservation(h.ip);
        if (obs) observations.push(obs);
      }
      const dns = h.dns as Record<string, unknown> | undefined;
      const names = dns?.reverse_dns_names;
      if (Array.isArray(names)) {
        for (const n of names) {
          if (typeof n !== "string") continue;
          const obs = hostObservation(n);
          if (obs) observations.push(obs);
        }
      }
    }
    return { observations, unparsed: observations.length === 0, format: "censys-json", notes: [] };
  } catch {
    return { observations: [], unparsed: true, format: "censys-json", notes: ["censys output is not valid JSON"] };
  }
}

function parseUrlscan(text: string): ParseResult {
  try {
    const rec = JSON.parse(text) as { results?: Array<Record<string, unknown>> };
    const observations: ParsedObservation[] = [];
    for (const r of rec.results ?? []) {
      const page = (r.page ?? {}) as Record<string, unknown>;
      const url = typeof page.url === "string" ? page.url : typeof r.url === "string" ? r.url : null;
      const domain = typeof page.domain === "string" ? page.domain : null;
      const obs = url ? urlObservation(url) : domain ? hostObservation(domain) : null;
      if (obs) observations.push(obs);
    }
    return { observations, unparsed: observations.length === 0, format: "urlscan-json", notes: [] };
  } catch {
    return { observations: [], unparsed: true, format: "urlscan-json", notes: ["urlscan output is not valid JSON"] };
  }
}

function pathObservation(raw: string, meta?: Record<string, string | number>): ParsedObservation | null {
  const v = raw.trim();
  // App-relative paths only: no scheme, no protocol-relative, no traversal.
  if (!v.startsWith("/") || v.startsWith("//") || v.includes("..") || /\s/.test(v) || v.length < 2 || v.length > 2048) return null;
  if (!/^\/[A-Za-z0-9._\-~%]+(?:\/[A-Za-z0-9._\-~%]*)*(?:\?[A-Za-z0-9._\-~%&=+]*)?$/.test(v)) return null;
  return { value: v, kind: "url", ...(meta ? { meta } : {}) };
}

function parseBrowser(text: string): ParseResult {
  const trimmed = text.trim();
  const observations: ParsedObservation[] = [];
  if (trimmed.startsWith("{")) {
    try {
      const rec = JSON.parse(trimmed) as {
        log?: { entries?: Array<{ request?: { url?: string; method?: string }; response?: { status?: number } }> };
      };
      const entries = rec.log?.entries ?? [];
      if (Array.isArray(entries)) {
        for (const e of entries) {
          const url = e.request?.url;
          if (typeof url !== "string") continue;
          const meta: Record<string, string | number> = {};
          if (e.request?.method) meta.method = e.request.method;
          if (typeof e.response?.status === "number") meta.status = e.response.status;
          const obs = urlObservation(url, meta) ?? pathObservation(url, meta);
          if (obs) observations.push(obs);
        }
        return { observations, unparsed: false, format: "browser-har", notes: [] };
      }
    } catch { /* fall through to JSONL/lines */ }
  }
  // JSONL captures ({url|route|endpoint, method, status}) or plain URL lines.
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    if (t.startsWith("{")) {
      try {
        const rec = JSON.parse(t) as Record<string, unknown>;
        const raw = typeof rec.url === "string" ? rec.url : typeof rec.route === "string" ? rec.route : typeof rec.endpoint === "string" ? rec.endpoint : null;
        if (!raw) continue;
        const meta: Record<string, string | number> = {};
        if (typeof rec.method === "string") meta.method = rec.method;
        if (typeof rec.status === "number") meta.status = rec.status;
        const obs = urlObservation(raw, meta) ?? pathObservation(raw, meta);
        if (obs) observations.push(obs);
        continue;
      } catch { continue; }
    }
    const obs = anyObservation(t.split(/[\s,]/)[0] ?? "") ?? pathObservation(t.split(/[\s,]/)[0] ?? "");
    if (obs) observations.push(obs);
  }
  return { observations, unparsed: false, format: "browser-lines", notes: [] };
}

function parseJs(text: string): ParseResult {
  const observations: ParsedObservation[] = [];
  const seen = new Set<string>();
  const add = (obs: ParsedObservation | null) => {
    if (!obs) return;
    const key = obs.value.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    observations.push(obs);
  };
  // Quoted app-relative paths: "/api/v1/users", '/graphql', `/v2/items/${id}` (template holes stripped).
  for (const m of text.matchAll(/["'`](\/[A-Za-z0-9._\-~%]+(?:\/[A-Za-z0-9._\-~%]*)*\/?(?:\?[^"'`\s]*)?)["'`]/g)) {
    const cleaned = m[1].replace(/\$\{[^}]*\}/g, ":param");
    add(pathObservation(cleaned) ?? urlObservation(cleaned));
  }
  // Absolute URLs appearing in bundles/config.
  for (const m of text.matchAll(/https?:\/\/[A-Za-z0-9._\-~%/:?&=+]+/g)) {
    add(urlObservation(m[0].replace(/[.,;]+$/, "")));
  }
  const notes: string[] = [];
  const lower = text.toLowerCase();
  if (/\.map["'`\s)]/.test(text) || lower.includes("sourcemap")) notes.push("source-map reference seen (candidate .map path is in observations if quoted)");
  if (lower.includes("swagger") || lower.includes("openapi")) notes.push("swagger/openapi reference seen (API-doc candidate; fetch only as an authorized, budgeted mapping step)");
  if (lower.includes("graphql")) notes.push("graphql reference seen (endpoint-presence candidate only; introspection-as-testing is assessment, not recon)");
  return { observations, unparsed: observations.length === 0, format: "js-text", notes };
}

export function parseReconOutput(sourceRaw: string, text: string): ParseResult {
  const source = normalizeSourceId(sourceRaw);
  switch (source) {
    case "subfinder": return parseLines(text, "subfinder-text");
    case "dnsx": return parseLines(text, "dnsx-text");
    case "httpx": return parseHttpx(text);
    case "katana": return parseKatana(text);
    case "ffuf": return parseFfuf(text);
    case "nmap": return parseNmapXml(text);
    case "crtsh": return parseCrtsh(text);
    case "wayback": return parseWayback(text);
    case "shodan": return parseShodan(text);
    case "censys": return parseCensys(text);
    case "urlscan": return parseUrlscan(text);
    case "browser": return parseBrowser(text);
    case "js": return parseJs(text);
    default:
      return { observations: [], unparsed: true, format: "unknown", notes: [`no ingest parser registered for source "${sourceRaw}"; raw output stored, nothing asserted`] };
  }
}

export interface ClassifiedObservation extends ParsedObservation {
  classification: ObservationClassification;
  confidenceHint: "low" | "medium";
}

/**
 * Deterministic classification against the known-value set (11.9 rules).
 * Passive index IPs (Shodan/Censys/urlscan) read `shared-infrastructure`:
 * a shared/CDN address never implies ownership or authorization.
 */
export function classifyObservation(obs: ParsedObservation, knownKeys: Set<string>, source = ""): ClassifiedObservation {
  const value = obs.value;
  if (value.startsWith("*.")) {
    return { ...obs, value: value.slice(2), classification: "wildcard-artefact", confidenceHint: "low" };
  }
  const keys = [value.toLowerCase(), ...(obs.hostKey ? [obs.hostKey.toLowerCase()] : [])];
  const alreadyKnown = keys.some((k) => knownKeys.has(k));
  if (!alreadyKnown && obs.kind === "ip" && ["shodan", "censys", "urlscan"].includes(source)) {
    return { ...obs, classification: "shared-infrastructure", confidenceHint: "low" };
  }
  return {
    ...obs,
    classification: alreadyKnown ? "already-known" : "candidate-new",
    confidenceHint: alreadyKnown ? "medium" : "low",
  };
}
