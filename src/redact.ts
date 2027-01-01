const SECRET_KEY = /(password|passwd|pwd|secret|token|api[-_]?key|access[-_]?key|authorization|cookie|credential|private[-_]?key|client[-_]?secret)/i;

type RedactRule = [RegExp, (m: string, g1?: string, g2?: string, g3?: string) => string];
const prefix = (_m: string, g1?: string) => (g1 ? `${g1}[REDACTED]` : "[REDACTED]");

const RULES: RedactRule[] = [
  [/-----BEGIN [^-]+ PRIVATE KEY-----[\s\S]*?-----END [^-]+ PRIVATE KEY-----/g, () => "[REDACTED]"],
  // JSON / quoted-object credential fields: {"password": "value"}, {'token': 'value'}
  [/("(?:password|passwd|pwd|secret|token|access[_-]?token|refresh[_-]?token|api[_-]?key|access[_-]?key|client[_-]?secret|authorization|cookie)"\s*:\s*")((?:\\[\s\S]|[^"\\])*)(")/gi,
    (_m, g1, _g2, g3) => `${g1 ?? ""}[REDACTED]${g3 ?? ""}`],
  [/('(?:password|passwd|pwd|secret|token|access[_-]?token|refresh[_-]?token|api[_-]?key|access[_-]?key|client[_-]?secret|authorization|cookie)'\s*:\s*')((?:\\[\s\S]|[^'\\])*)(')/gi,
    (_m, g1, _g2, g3) => `${g1 ?? ""}[REDACTED]${g3 ?? ""}`],
  // Quoted assignments: password="two words"
  [/((?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|client[_-]?secret)\s*[:=]\s*")(?:\\[\s\S]|[^"\\])*(")/gi,
    (_m, g1, g2) => `${g1 ?? ""}[REDACTED]${g2 ?? ""}`],
  [/((?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|client[_-]?secret)\s*[:=]\s*')(?:\\[\s\S]|[^'\\])*(')/gi,
    (_m, g1, g2) => `${g1 ?? ""}[REDACTED]${g2 ?? ""}`],
  // URL userinfo passwords: https://user:pass@host/
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^:\s/@]+:)[^@\s/]+@/gi, prefix],
  // Presigned-URL signatures and AWS access key ids in query strings/headers.
  [/((?:x-amz-signature|awsaccesskeyid|signature)\s*[:=]\s*)[^\s&,;'"]+/gi, prefix],
  [/(authorization\s*:\s*)(bearer|basic|token)?\s*[^\s,;]+/gi, prefix],
  [/((?:set-)?cookie\s*:\s*)[^\r\n]+/gi, prefix],
  [/\b(bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, prefix],
  [/((?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|client[_-]?secret)\s*[:=]\s*)(?!["\x27]\[REDACTED\]["\x27])[^\s,;]+/gi, prefix],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/g, () => "[REDACTED]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, () => "[REDACTED]"],
  [/\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g, () => "[REDACTED]"],
  [/\bsk-[A-Za-z0-9_-]{16,}\b/g, () => "[REDACTED]"],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, () => "[REDACTED]"],
  [/\bglpat-[A-Za-z0-9_-]{16,}\b/g, () => "[REDACTED]"],
  [/\bAIza[0-9A-Za-z_-]{20,}\b/g, () => "[REDACTED]"],
];

/** Remove credentials/secrets from text before it is persisted anywhere. */
export function redactSecrets(text: string): string {
  let out = text;
  for (const [pattern, replace] of RULES) {
    pattern.lastIndex = 0;
    out = out.replace(pattern, replace);
  }
  return out;
}

const STRONG_SECRET_KEY = /(password|passwd|pwd|secret|token|api[-_]?key|access[-_]?key|credential|private[-_]?key|cookie|client[-_]?secret)/i;

export function redactValue(value: unknown): unknown {
  if (typeof value === "string") return redactSecrets(value);
  if (Array.isArray(value)) return value.map(redactValue);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === null || v === undefined) { out[k] = v; continue; }
      if (typeof v === "object") {
        // Structured values under strongly secret-named keys are redacted
        // whole ({token: {value: ...}} must not leak through structure).
        // Structural containers such as scope.authorization still recurse.
        out[k] = STRONG_SECRET_KEY.test(k) ? "[REDACTED]" : redactValue(v);
      } else {
        out[k] = SECRET_KEY.test(k) ? "[REDACTED]" : redactValue(v);
      }
    }
    return out;
  }
  return value;
}
