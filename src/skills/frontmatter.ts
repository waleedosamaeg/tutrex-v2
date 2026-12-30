import { parseYaml } from "../yamlio.js";

export interface FrontmatterResult {
  data: Record<string, unknown>;
  body: string;
  hasFrontmatter: boolean;
}

export function parseFrontmatter(text: string): FrontmatterResult {
  const normalized = text.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) return { data: {}, body: normalized, hasFrontmatter: false };
  const end = normalized.indexOf("\n---", 4);
  if (end < 0) return { data: {}, body: normalized, hasFrontmatter: false };
  const yamlText = normalized.slice(4, end);
  const bodyStart = normalized.indexOf("\n", end + 1);
  const body = bodyStart >= 0 ? normalized.slice(bodyStart + 1) : "";
  let data: Record<string, unknown> = {};
  try {
    const parsed = parseYaml<unknown>(yamlText, "frontmatter");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) data = parsed as Record<string, unknown>;
  } catch {
    data = {};
  }
  return { data, body, hasFrontmatter: true };
}
