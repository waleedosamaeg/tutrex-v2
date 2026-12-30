import { parse, stringify } from "yaml";
import { TutrexError } from "./errors.js";

export function parseYaml<T = unknown>(text: string, source = "YAML"): T {
  try {
    return parse(text) as T;
  } catch (e) {
    throw new TutrexError(`${source}: invalid YAML — ${(e as Error).message}`, "E_VALIDATION");
  }
}

export function stringifyYaml(value: unknown): string {
  const out = stringify(value, { lineWidth: 0 });
  return out.endsWith("\n") ? out : out + "\n";
}
