import * as fs from "node:fs";
import * as path from "node:path";
import { packageRoot } from "./paths.js";

export const SCHEMA_VERSION = 1;
export const TEMPLATE_VERSION = "1.2.0";
export const OPENCODE_DOCS_URL = "https://opencode.ai/docs/";

interface RuntimePin {
  bundledNodeVersion: string;
  bundledNodeChannel: string;
  minimumDevelopmentNode: string;
  testedDevelopmentNode: string;
}

const FALLBACK_PIN: RuntimePin = {
  bundledNodeVersion: "26.15.1",
  bundledNodeChannel: "LTS (Lithium)",
  minimumDevelopmentNode: "22.14.0",
  testedDevelopmentNode: "22.14.0",
};

export function runtimePin(): RuntimePin {
  try {
    const p = path.join(packageRoot(import.meta.url), "runtime-pin.json");
    const parsed = JSON.parse(fs.readFileSync(p, "utf8")) as Partial<RuntimePin>;
    return { ...FALLBACK_PIN, ...parsed };
  } catch {
    return FALLBACK_PIN;
  }
}

export function tutrexVersion(): string {
  try {
    const p = path.join(packageRoot(import.meta.url), "package.json");
    const parsed = JSON.parse(fs.readFileSync(p, "utf8")) as { version?: string };
    if (typeof parsed.version === "string" && parsed.version.length > 0) return parsed.version;
  } catch { /* fall through */ }
  return "1.4.0";
}

/** Compare dotted versions; returns -1/0/1. */
export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/, "").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/, "").split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

export function nodeMeetsMinimum(version: string, minimum: string): boolean {
  return compareVersions(version, minimum) >= 0;
}
