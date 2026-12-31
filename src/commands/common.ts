import { createInterface } from "node:readline/promises";
import { TutrexError, EXIT } from "../errors.js";
import { openProject, exportProjectState, type ProjectContext } from "../state/project.js";

export interface CmdCtx {
  args: string[];
  options: Map<string, string | string[] | true>;
  json: boolean;
}

const BOOLEAN_FLAGS = new Set([
  "help", "version", "json", "yes", "approve", "force", "learning", "no-learning",
  "verified", "clear", "on", "off", "skip-gate", "allow-unverified", "sudo",
  "allow-sudo", "global", "project", "stable", "install", "no-record", "verbose", "check-only", "update", "no-update-check",
  "check", "rollback", "apply", "execution", "from-library", "no-quiz", "sanitize-for-sharing",
]);

export function parseArgv(argv: string[]): CmdCtx {
  const options = new Map<string, string | string[] | true>();
  const args: string[] = [];
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok === "--json") { json = true; options.set("json", true); continue; }
    if (tok.startsWith("--")) {
      const eq = tok.indexOf("=");
      if (eq > 2) {
        const key = tok.slice(2, eq);
        addOpt(options, key, tok.slice(eq + 1));
        continue;
      }
      const key = tok.slice(2);
      if (BOOLEAN_FLAGS.has(key)) { options.set(key, true); continue; }
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        addOpt(options, key, next);
        i++;
      } else {
        options.set(key, true);
      }
      continue;
    }
    args.push(tok);
  }
  return { args, options, json };
}

function addOpt(options: Map<string, string | string[] | true>, key: string, value: string): void {
  const existing = options.get(key);
  if (existing === undefined) options.set(key, value);
  else if (Array.isArray(existing)) existing.push(value);
  else if (typeof existing === "string") options.set(key, [existing, value]);
  else options.set(key, [value]);
}

export function opt(ctx: CmdCtx, name: string): string | undefined {
  const v = ctx.options.get(name);
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v[0];
  return undefined;
}

export function optList(ctx: CmdCtx, name: string, splitComma = true): string[] {
  const v = ctx.options.get(name);
  if (v === undefined || v === true) return [];
  const raw = Array.isArray(v) ? v : [v];
  const out: string[] = [];
  for (const item of raw) {
    if (splitComma) out.push(...item.split(",").map((s) => s.trim()).filter(Boolean));
    else if (item.trim()) out.push(item);
  }
  return out;
}

export function has(ctx: CmdCtx, name: string): boolean {
  return ctx.options.has(name);
}

export function pos(ctx: CmdCtx, i = 0): string | undefined {
  return ctx.args[i];
}

export function print(ctx: CmdCtx, text: string, data?: unknown): void {
  if (ctx.json && data !== undefined) {
    console.log(JSON.stringify(data, null, 2));
  } else {
    console.log(text);
  }
}

export async function confirmAction(ctx: CmdCtx, promptText: string): Promise<boolean> {
  if (has(ctx, "approve") || has(ctx, "yes")) return true;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await Promise.race([
      rl.question(`${promptText} [type "yes" to approve]: `),
      new Promise<string>((resolve) => rl.once("close", () => resolve(""))),
    ]);
    const normalized = answer.trim().toLowerCase();
    return normalized === "yes" || normalized === "y";
  } finally {
    rl.close();
  }
}

export async function askLine(question: string, fallback: string): Promise<string> {
  if (!process.stdin.isTTY) return fallback;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(question);
    return answer.trim().length > 0 ? answer.trim() : fallback;
  } finally {
    rl.close();
  }
}

export function withProject<T>(fn: (ctx: ProjectContext) => T, opts: { exportAfter?: boolean } = {}): T {
  const ctx = openProject(process.cwd());
  try {
    const out = fn(ctx);
    if (opts.exportAfter !== false) exportProjectState(ctx);
    return out;
  } finally {
    ctx.store.close();
  }
}

export function requireArg(ctx: CmdCtx, index: number, label: string): string {
  const v = ctx.args[index];
  if (!v || v.startsWith("--")) {
    throw new TutrexError(`missing ${label}. See \`tutrex --help\` for usage.`, "E_USAGE", EXIT.USAGE);
  }
  return v;
}
