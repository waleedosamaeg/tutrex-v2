export const EXIT = {
  OK: 0,
  ERROR: 1,
  USAGE: 2,
  SCOPE_DENIED: 3,
  CONFLICT: 4,
  APPROVAL_REQUIRED: 5,
} as const;

export class TutrexError extends Error {
  readonly code: string;
  readonly exitCode: number;
  constructor(message: string, code = "E_TUTREX", exitCode: number = EXIT.ERROR) {
    super(message);
    this.name = "TutrexError";
    this.code = code;
    this.exitCode = exitCode;
  }
}

export function usageError(message: string): TutrexError {
  return new TutrexError(message, "E_USAGE", EXIT.USAGE);
}

export function ensure(condition: unknown, message: string, code?: string, exitCode?: number): asserts condition {
  if (!condition) throw new TutrexError(message, code, exitCode);
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function asRecord(v: unknown, path: string): Record<string, unknown> {
  if (!isRecord(v)) throw new TutrexError(`${path}: expected an object`, "E_VALIDATION");
  return v;
}

export function asString(v: unknown, path: string): string {
  if (typeof v !== "string") throw new TutrexError(`${path}: expected a string`, "E_VALIDATION");
  return v;
}

export function optString(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

export function asArray(v: unknown, path: string): unknown[] {
  if (!Array.isArray(v)) throw new TutrexError(`${path}: expected an array`, "E_VALIDATION");
  return v;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function newId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  return `${prefix}_${rand}`;
}

export function slugify(input: string, fallback = "tutrex-project"): string {
  const s = input
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, " ")
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return s.length > 0 ? s : fallback;
}
