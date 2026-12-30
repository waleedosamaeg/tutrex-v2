const SECRET_KEY = /(pass(word)?|secret|token|api[-_]?key|authorization|cookie|session|credential|private[-_]?key)/i;

const PATTERNS: RegExp[] = [
  /-----BEGIN [^-]+ PRIVATE KEY-----[\s\S]*?-----END [^-]+ PRIVATE KEY-----/g,
  /(authorization\s*:\s*)(bearer|basic|token)?\s*[^\s,;]+/gi,
  /((?:set-)?cookie\s*:\s*)[^\r\n]+/gi,
  /\b(bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi,
  /((?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)\s*[:=]\s*)[^\s,;]+/gi,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g,
];

/** Remove credentials/secrets from text before it is persisted anywhere. */
export function redactSecrets(text: string): string {
  let out = text;
  for (const p of PATTERNS) {
    p.lastIndex = 0;
    out = out.replace(p, (_m, g1?: string) => (g1 ? `${g1}[REDACTED]` : "[REDACTED]"));
  }
  return out;
}

export function redactValue(value: unknown): unknown {
  if (typeof value === "string") return redactSecrets(value);
  if (Array.isArray(value)) return value.map(redactValue);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SECRET_KEY.test(k) && (typeof v === "string" || typeof v === "number") ? "[REDACTED]" : redactValue(v);
    }
    return out;
  }
  return value;
}
