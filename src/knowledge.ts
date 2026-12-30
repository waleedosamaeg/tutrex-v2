import { TutrexError, optString, nowIso } from "./errors.js";

export type TrustClass = "official-standard" | "official-documentation" | "recognized-research" | "training-provider" | "user-provided" | "unverified-external";
export const TRUST_CLASSES: TrustClass[] = ["official-standard", "official-documentation", "recognized-research", "training-provider", "user-provided", "unverified-external"];

export interface KnowledgeSource {
  id: string;
  title: string;
  publisher: string;
  urlOrPath: string;
  publicationDate?: string;
  retrievedAt: string;
  lastVerifiedAt?: string;
  version?: string;
  topic: string;
  trust: TrustClass;
  license?: string;
  relatedSkills: string[];
  reviewStatus: "seeded" | "reviewed" | "stale" | "needs-review";
  notes?: string;
}

export function seedKnowledge(): KnowledgeSource[] {
  const today = nowIso().slice(0, 10);
  const mk = (s: Omit<KnowledgeSource, "retrievedAt" | "lastVerifiedAt" | "reviewStatus">): KnowledgeSource => ({
    ...s, retrievedAt: today, reviewStatus: "seeded",
  });
  return [
    mk({ id: "owasp-wstg", title: "OWASP Web Security Testing Guide", publisher: "OWASP Foundation", urlOrPath: "https://owasp.org/www-project-web-security-testing-guide/", version: "4.2", topic: "web testing methodology", trust: "official-standard", relatedSkills: ["methodology-planner", "recon-assistant", "web-app-mapper"] }),
    mk({ id: "owasp-asvs", title: "OWASP Application Security Verification Standard", publisher: "OWASP Foundation", urlOrPath: "https://owasp.org/www-project-application-security-verification-standard/", version: "5.0", topic: "verification requirements", trust: "official-standard", relatedSkills: ["security-finding-reviewer", "pentest-report-writer"] }),
    mk({ id: "owasp-api-security", title: "OWASP API Security Top 10", publisher: "OWASP Foundation", urlOrPath: "https://owasp.org/API-Security/", version: "2023", topic: "api security", trust: "official-standard", relatedSkills: ["http-traffic-analyzer", "technology-profiler"] }),
    mk({ id: "portswigger-academy", title: "PortSwigger Web Security Academy", publisher: "PortSwigger", urlOrPath: "https://portswigger.net/web-security", topic: "training labs", trust: "training-provider", relatedSkills: ["learning-tutor", "knowledge-tracker"] }),
  ];
}

export function validateKnowledgeInput(raw: Record<string, unknown>, existingIds: Set<string>): KnowledgeSource {
  const id = optString(raw.id);
  const title = optString(raw.title);
  const urlOrPath = optString(raw.urlOrPath) ?? optString(raw.url);
  const publisher = optString(raw.publisher) ?? "unknown";
  const topic = optString(raw.topic) ?? "general";
  if (!id || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) throw new TutrexError("knowledge.id must be lowercase kebab-case", "E_VALIDATION");
  if (existingIds.has(id)) throw new TutrexError(`knowledge source "${id}" already exists`, "E_VALIDATION");
  if (!title) throw new TutrexError("knowledge.title is required", "E_VALIDATION");
  if (!urlOrPath) throw new TutrexError("knowledge.urlOrPath is required", "E_VALIDATION");
  const trustRaw = optString(raw.trust) ?? "user-provided";
  if (!TRUST_CLASSES.includes(trustRaw as TrustClass)) throw new TutrexError(`knowledge.trust must be one of ${TRUST_CLASSES.join(", ")}`, "E_VALIDATION");
  return {
    id, title, publisher, urlOrPath,
    publicationDate: optString(raw.publicationDate),
    retrievedAt: optString(raw.retrievedAt) ?? nowIso().slice(0, 10),
    lastVerifiedAt: optString(raw.lastVerifiedAt),
    version: optString(raw.version),
    topic, trust: trustRaw as TrustClass,
    license: optString(raw.license),
    relatedSkills: Array.isArray(raw.relatedSkills) ? raw.relatedSkills.filter((x): x is string => typeof x === "string") : [],
    reviewStatus: "needs-review",
    notes: optString(raw.notes),
  };
}
