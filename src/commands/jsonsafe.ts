import { TutrexError } from "../errors.js";

export function parseJsonSafe(text: string, label: string): unknown {
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new TutrexError(`${label}: invalid JSON — ${(e as Error).message}`, "E_VALIDATION");
  }
}
