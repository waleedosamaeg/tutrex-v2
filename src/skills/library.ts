import * as fs from "node:fs";
import * as path from "node:path";
import { TutrexError, nowIso, slugify } from "../errors.js";
import { atomicWriteFile, writeJsonFile, sha256File, backupFile } from "../atomic.js";
import { globalLibraryRoot } from "../paths.js";
import { parseFrontmatter } from "./frontmatter.js";
import { TEMPLATE_VERSION } from "../version.js";

export type SkillStatus = "draft" | "experimental" | "validated" | "stable" | "deprecated" | "disabled";
export const SKILL_STATUSES: SkillStatus[] = ["draft", "experimental", "validated", "stable", "deprecated", "disabled"];

export interface SkillVersion {
  version: string;
  changelog: string;
  updatedAt: string;
  validation?: { errors: number; warnings: number };
  tests?: { passed: number; failed: number };
}

export interface SkillRegistryEntry {
  id: string;
  name: string;
  description: string;
  category: string;
  owner: "tutrex" | "user";
  origin: string;
  sourceUrlOrPath?: string;
  currentVersion: string;
  versions: SkillVersion[];
  compatibility: string;
  dependencies: string[];
  license?: string;
  validationStatus: string;
  testResults?: { passed: number; failed: number };
  lastUpdatedAt: string;
  lastReviewAt?: string;
  status: SkillStatus;
  relatedSkills: string[];
  managed: boolean;
}

export interface SkillRegistryFile {
  schemaVersion: 1;
  skills: SkillRegistryEntry[];
}

export interface ProjectSkillInstall {
  id: string;
  version: string;
  origin: string;
  managed: boolean;
  checksum: string;
  installedAt: string;
  status: string;
}

export function skillIdValid(id: string): boolean {
  return /^[a-z0-9]+(-[a-z0-9]+)*$/.test(id) && id.length >= 1 && id.length <= 64;
}

export function libraryRegistryPath(root: string = globalLibraryRoot()): string {
  return path.join(root, "registry.json");
}

export function readLibraryRegistry(root: string = globalLibraryRoot()): SkillRegistryFile {
  const p = libraryRegistryPath(root);
  if (!fs.existsSync(p)) return { schemaVersion: 1, skills: [] };
  return JSON.parse(fs.readFileSync(p, "utf8")) as SkillRegistryFile;
}

export function writeLibraryRegistry(reg: SkillRegistryFile, root: string = globalLibraryRoot()): void {
  fs.mkdirSync(root, { recursive: true });
  writeJsonFile(libraryRegistryPath(root), reg);
}

export function librarySkillDir(id: string, root: string = globalLibraryRoot()): string {
  return path.join(root, "skills", id);
}

export function copyDir(src: string, dest: string): void {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else if (entry.isFile()) {
      fs.mkdirSync(path.dirname(d), { recursive: true });
      fs.copyFileSync(s, d);
    }
  }
}

export function dirFingerprint(dir: string): string {
  const files: string[] = [];
  const walk = (d: string, rel: string) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const r = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(path.join(d, entry.name), r);
      else if (entry.isFile()) files.push(r);
    }
  };
  if (fs.existsSync(dir)) walk(dir, "");
  files.sort();
  let acc = "";
  for (const f of files) acc += `${f}:${sha256File(path.join(dir, ...f.split("/")))}\n`;
  return acc;
}

export function readSkillFile(skillDir: string): string {
  const p = path.join(skillDir, "SKILL.md");
  if (!fs.existsSync(p)) throw new TutrexError(`SKILL.md not found in ${skillDir}`, "E_NOT_FOUND");
  return fs.readFileSync(p, "utf8");
}

/** Scaffold a new Skill directory with OpenCode-compatible frontmatter. */
export function scaffoldSkill(dir: string, input: { id: string; name: string; description: string }): void {
  fs.mkdirSync(path.join(dir, "references"), { recursive: true });
  fs.mkdirSync(path.join(dir, "templates"), { recursive: true });
  const fm = `---\nname: ${input.name}\ndescription: ${input.description}\n---\n`;
  const body = `# ${input.name}

## When to use

${input.description}

## Preconditions

- Confirm the current project state and scope before acting.

## Workflow

1. Gather the inputs this skill needs.
2. Apply the method step by step.
3. Persist results through the tutrex CLI so they survive context compaction.

## Expected outputs

- A structured result the primary Agent can record.

## Safety and scope

- This skill grants no extra permissions. All external effects still require scope validation and approval.
`;
  atomicWriteFile(path.join(dir, "SKILL.md"), fm + "\n" + body);
}

export interface SkillValidation {
  id: string;
  dir: string;
  errors: string[];
  warnings: string[];
  name?: string;
  description?: string;
  bytes: number;
}

const REQUIRED_SECTIONS = ["when to use", "preconditions", "workflow"];

export function validateSkillDir(dir: string, id?: string): SkillValidation {
  const resolvedId = id ?? path.basename(dir);
  const errors: string[] = [];
  const warnings: string[] = [];
  const skillMd = path.join(dir, "SKILL.md");
  if (!fs.existsSync(skillMd)) {
    return { id: resolvedId, dir, errors: ["SKILL.md is missing"], warnings, bytes: 0 };
  }
  const text = fs.readFileSync(skillMd, "utf8");
  const { data, body, hasFrontmatter } = parseFrontmatter(text);
  if (!hasFrontmatter) errors.push("SKILL.md has no YAML frontmatter");
  const name = typeof data.name === "string" ? data.name : undefined;
  const description = typeof data.description === "string" ? data.description : undefined;
  if (!name) errors.push("frontmatter.name is missing (OpenCode display name)");
  if (!description) errors.push("frontmatter.description is missing (skill will not be advertised to the model)");
  if (!skillIdValid(resolvedId)) warnings.push(`skill id "${resolvedId}" should be lowercase kebab-case (1-64 chars)`);
  const bytes = Buffer.byteLength(body, "utf8");
  if (bytes > 30000) warnings.push(`skill body is ${bytes} bytes — consider moving detail into references/ (context efficiency)`);
  const lower = body.toLowerCase();
  for (const section of REQUIRED_SECTIONS) {
    if (!lower.includes(section)) warnings.push(`body does not contain a "${section}" section`);
  }
  if (!lower.includes("safety") && !lower.includes("scope")) {
    warnings.push("body does not mention safety/scope considerations");
  }
  const dangerous: Array<[RegExp, string]> = [
    [/curl[^\n]*\|\s*(sh|bash|zsh)/i, "pipe-to-shell installer pattern (curl | sh)"],
    [/ignore (all )?(previous|prior) instructions/i, "instruction-override language"],
    [/disable (all )?permissions/i, "blanket permission-disabling language"],
    [/executionpolicy\s+unrestricted/i, "global execution-policy weakening"],
    [/chmod\s+777/i, "world-writable permission pattern"],
  ];
  for (const [re, label] of dangerous) {
    if (re.test(body)) errors.push(`dangerous pattern detected: ${label}`);
  }
  return { id: resolvedId, dir, errors, warnings, name, description, bytes };
}

export interface SkillTestResult {
  id: string;
  passed: number;
  failed: number;
  failures: string[];
  notes: string[];
}

export function runSkillTests(dir: string, id?: string): SkillTestResult {
  const resolvedId = id ?? path.basename(dir);
  const failures: string[] = [];
  const notes: string[] = [];
  let passed = 0;
  let failed = 0;
  const check = (label: string, ok: boolean) => {
    if (ok) passed++; else { failed++; failures.push(label); }
  };
  const validation = validateSkillDir(dir, resolvedId);
  check(`structural validation (${validation.errors.length} errors)`, validation.errors.length === 0);
  const fixturesPath = path.join(dir, "fixtures.json");
  const skillText = fs.existsSync(path.join(dir, "SKILL.md")) ? fs.readFileSync(path.join(dir, "SKILL.md"), "utf8") : "";
  if (fs.existsSync(fixturesPath)) {
    try {
      const fixtures = JSON.parse(fs.readFileSync(fixturesPath, "utf8")) as {
        expectContains?: string[]; expectNotContains?: string[]; maxBytes?: number; requiredName?: string;
      };
      for (const needle of fixtures.expectContains ?? []) {
        check(`contains "${needle}"`, skillText.includes(needle));
      }
      for (const needle of fixtures.expectNotContains ?? []) {
        check(`does not contain "${needle}"`, !skillText.toLowerCase().includes(needle.toLowerCase()));
      }
      if (fixtures.maxBytes) check(`body <= ${fixtures.maxBytes} bytes (got ${validation.bytes})`, validation.bytes <= fixtures.maxBytes);
      if (fixtures.requiredName) check(`frontmatter name is "${fixtures.requiredName}"`, validation.name === fixtures.requiredName);
    } catch (e) {
      failed++;
      failures.push(`fixtures.json is invalid: ${(e as Error).message}`);
    }
  } else {
    notes.push("no fixtures.json beside SKILL.md — only structural checks ran");
  }
  return { id: resolvedId, passed, failed, failures, notes };
}

export function bumpPatch(version: string): string {
  const parts = version.split(".").map((n) => parseInt(n, 10) || 0);
  while (parts.length < 3) parts.push(0);
  parts[2] += 1;
  return parts.join(".");
}

export function seedGlobalLibrary(templatesSkillsDir: string, root: string = globalLibraryRoot()): { seeded: string[] } {
  fs.mkdirSync(path.join(root, "skills"), { recursive: true });
  const reg = readLibraryRegistry(root);
  const seeded: string[] = [];
  if (!fs.existsSync(templatesSkillsDir)) return { seeded };
  for (const entry of fs.readdirSync(templatesSkillsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const srcDir = path.join(templatesSkillsDir, entry.name);
    if (!fs.existsSync(path.join(srcDir, "SKILL.md"))) continue;
    if (reg.skills.some((s) => s.id === entry.name)) continue;
    const text = fs.readFileSync(path.join(srcDir, "SKILL.md"), "utf8");
    const { data } = parseFrontmatter(text);
    const libDir = librarySkillDir(entry.name, root);
    const versionDir = path.join(libDir, "versions", TEMPLATE_VERSION);
    copyDir(srcDir, versionDir);
    copyDir(srcDir, path.join(libDir, "current"));
    reg.skills.push({
      id: entry.name,
      name: typeof data.name === "string" ? data.name : entry.name,
      description: typeof data.description === "string" ? data.description : "",
      category: "security",
      owner: "tutrex",
      origin: "tutrex-template",
      sourceUrlOrPath: `templates/workspace/.opencode/skills/${entry.name}`,
      currentVersion: TEMPLATE_VERSION,
      versions: [{ version: TEMPLATE_VERSION, changelog: `Initial TUTREX template skill (template v${TEMPLATE_VERSION})`, updatedAt: nowIso() }],
      compatibility: "opencode-v2",
      dependencies: [],
      validationStatus: "validated-by-template-tests",
      lastUpdatedAt: nowIso(),
      status: "stable",
      relatedSkills: [],
      managed: true,
    });
    seeded.push(entry.name);
  }
  if (seeded.length) writeLibraryRegistry(reg, root);
  return { seeded };
}

export function findSkillEntry(reg: SkillRegistryFile, id: string): SkillRegistryEntry | undefined {
  return reg.skills.find((s) => s.id === id);
}

export function upsertLibrarySkill(entry: SkillRegistryEntry, root: string = globalLibraryRoot()): void {
  const reg = readLibraryRegistry(root);
  const idx = reg.skills.findIndex((s) => s.id === entry.id);
  if (idx >= 0) reg.skills[idx] = entry; else reg.skills.push(entry);
  writeLibraryRegistry(reg, root);
}

export function projectSkillRegistryPath(projectDir: string): string {
  return path.join(projectDir, ".tutrex", "skill-registry.json");
}

export function readProjectSkills(projectDir: string): { installed: ProjectSkillInstall[] } {
  const p = projectSkillRegistryPath(projectDir);
  if (!fs.existsSync(p)) return { installed: [] };
  return JSON.parse(fs.readFileSync(p, "utf8")) as { installed: ProjectSkillInstall[] };
}

export function writeProjectSkills(projectDir: string, data: { installed: ProjectSkillInstall[] }): void {
  writeJsonFile(projectSkillRegistryPath(projectDir), data);
}

export function installSkillIntoProject(
  projectDir: string,
  skillId: string,
  sourceDir: string,
  opts: { version: string; origin: string; managed: boolean; force?: boolean; status?: string } = { version: "1.0.0", origin: "library", managed: true },
): ProjectSkillInstall {
  if (!skillIdValid(skillId)) throw new TutrexError(`invalid skill id "${skillId}"`, "E_VALIDATION");
  const dest = path.join(projectDir, ".opencode", "skills", skillId);
  const reg = readProjectSkills(projectDir);
  const existing = reg.installed.find((s) => s.id === skillId);
  if (fs.existsSync(dest) && !existing && !opts.force) {
    // A user-owned skill with the same id: never silently overwrite.
    throw new TutrexError(
      `a skill directory already exists at .opencode/skills/${skillId} and is not registered as TUTREX-managed; use --force (after review) to replace it`,
      "E_CONFLICT", 4,
    );
  }
  if (fs.existsSync(dest) && existing && !opts.force) {
    const same = dirFingerprint(dest) === dirFingerprint(sourceDir);
    if (!same) {
      throw new TutrexError(`skill "${skillId}" is already installed with different content; use \`tutrex skills update\` or --force`, "E_CONFLICT", 4);
    }
  }
  if (fs.existsSync(dest) && opts.force) {
    backupFile(path.join(dest, "SKILL.md"), path.join(projectDir, ".tutrex", "backups", `skill-${skillId}-${Date.now()}`));
    fs.rmSync(dest, { recursive: true, force: true });
  }
  copyDir(sourceDir, dest);
  const install: ProjectSkillInstall = {
    id: skillId,
    version: opts.version,
    origin: opts.origin,
    managed: opts.managed,
    checksum: sha256File(path.join(dest, "SKILL.md")),
    installedAt: nowIso(),
    status: opts.status ?? "installed",
  };
  const installed = existing ? reg.installed.map((s) => (s.id === skillId ? install : s)) : [...reg.installed, install];
  writeProjectSkills(projectDir, { installed });
  return install;
}

export function slugSkillId(input: string): string {
  return slugify(input, "my-skill").slice(0, 64);
}
