import * as fs from "node:fs";
import * as path from "node:path";
import { TutrexError, EXIT, nowIso, slugify } from "../errors.js";
import { withProject, opt, has, pos, requireArg, print, type CmdCtx } from "./common.js";
import { findTutrexProject, globalLibraryRoot } from "../paths.js";
import { openProject, exportProjectState } from "../state/project.js";
import {
  readLibraryRegistry, writeLibraryRegistry, librarySkillDir, copyDir, scaffoldSkill,
  validateSkillDir, runSkillTests, bumpPatch, skillIdValid, slugSkillId,
  readProjectSkills, writeProjectSkills, installSkillIntoProject, dirFingerprint,
  findSkillEntry, seedGlobalLibrary, SKILL_STATUSES, type SkillRegistryEntry,
} from "../skills/library.js";
import { templatesDir } from "../paths.js";
import { parseFrontmatter } from "../skills/frontmatter.js";
import { redactSecrets } from "../redact.js";

function projectOrThrow(): string {
  const dir = findTutrexProject(process.cwd());
  if (!dir) throw new TutrexError("this skills operation needs a TUTREX project (run inside a workspace, or use --global for library-only operations)", "E_NOT_FOUND", EXIT.USAGE);
  return dir;
}

function listFiles(dir: string, base = dir, acc: string[] = []): string[] {
  if (!fs.existsSync(dir)) return acc;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) listFiles(full, base, acc);
    else if (e.isFile()) acc.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return acc.sort();
}

function changedFiles(a: string, b: string): { added: string[]; removed: string[]; changed: string[] } {
  const fa = new Map(listFiles(a).map((f) => [f, fingerprintFile(path.join(a, ...f.split("/")))]));
  const fb = new Map(listFiles(b).map((f) => [f, fingerprintFile(path.join(b, ...f.split("/")))]));
  const added = [...fb.keys()].filter((f) => !fa.has(f));
  const removed = [...fa.keys()].filter((f) => !fb.has(f));
  const changed = [...fa.keys()].filter((f) => fb.has(f) && fa.get(f) !== fb.get(f));
  return { added, removed, changed };
}

function fingerprintFile(p: string): string {
  return fs.existsSync(p) ? String(fs.statSync(p).size) + ":" + fs.readFileSync(p).length : "";
}

export function cmdSkillsList(ctx: CmdCtx): void {
  const globalOnly = has(ctx, "global");
  const projectDir = findTutrexProject(process.cwd());
  if (globalOnly || !projectDir) {
    seedGlobalLibrary(path.join(templatesDir(), ".opencode", "skills"));
    const reg = readLibraryRegistry();
    if (ctx.json) { print(ctx, "", reg.skills); return; }
    if (!reg.skills.length) console.log("Shared TUTREX Skills library is empty. Run `tutrex skills create <id>` or `tutrex init` to seed it.");
    for (const s of reg.skills) console.log(`- ${s.id} [${s.status} v${s.currentVersion}] ${s.name} — ${s.description}`);
    return;
  }
  const installed = readProjectSkills(projectDir).installed;
  const reg = readLibraryRegistry();
  if (ctx.json) { print(ctx, "", { installed, library: reg.skills.map((s) => s.id) }); return; }
  console.log("Installed in this project:");
  if (!installed.length) console.log("- (none)");
  for (const s of installed) console.log(`- ${s.id} [v${s.version} ${s.managed ? "tutrex-managed" : "user-owned"}] origin=${s.origin}`);
  const notInstalled = reg.skills.filter((s) => !installed.some((i) => i.id === s.id));
  if (notInstalled.length) {
    console.log("\nAvailable in the shared library (not installed here) — `tutrex skills add <id>`:");
    for (const s of notInstalled) console.log(`- ${s.id} [${s.status} v${s.currentVersion}] ${s.name}`);
  }
}

export function cmdSkillsSearch(ctx: CmdCtx): void {
  const query = (requireArg(ctx, 0, "search query")).toLowerCase();
  seedGlobalLibrary(templatesDir());
  const reg = readLibraryRegistry();
  const hits = reg.skills.filter((s) =>
    s.id.includes(query) || s.name.toLowerCase().includes(query) || s.description.toLowerCase().includes(query) || s.category.toLowerCase().includes(query));
  const projectDir = findTutrexProject(process.cwd());
  const installedIds = projectDir ? new Set(readProjectSkills(projectDir).installed.map((i) => i.id)) : new Set<string>();
  if (ctx.json) { print(ctx, "", hits.map((h) => ({ ...h, installedHere: installedIds.has(h.id) }))); return; }
  if (!hits.length) console.log(`No skills match "${query}". The Agent should inspect installed + library skills, then consider improving an existing skill or creating a new one (see /find-skill).`);
  for (const h of hits) console.log(`- ${h.id} [${h.status} v${h.currentVersion}${installedIds.has(h.id) ? ", installed here" : ""}] ${h.name} — ${h.description}`);
}

export function cmdSkillsCreate(ctx: CmdCtx): void {
  const rawId = requireArg(ctx, 0, "skill id");
  const id = skillIdValid(rawId) ? rawId : slugSkillId(rawId);
  if (id !== rawId) console.log(`Note: skill id normalized "${rawId}" -> "${id}"`);
  const name = opt(ctx, "name") ?? rawId.split("-").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
  const description = opt(ctx, "description") ?? `User-authored skill: ${name}`;
  const root = globalLibraryRoot();
  const libDir = librarySkillDir(id, root);
  if (fs.existsSync(libDir)) throw new TutrexError(`skill "${id}" already exists in the shared library; use \`tutrex skills update\` or pick another id`, "E_CONFLICT", EXIT.CONFLICT);
  const versionDir = path.join(libDir, "versions", "0.1.0");
  scaffoldSkill(versionDir, { id, name, description });
  copyDir(versionDir, path.join(libDir, "current"));
  const reg = readLibraryRegistry(root);
  reg.skills.push({
    id, name, description,
    category: opt(ctx, "category") ?? "user",
    owner: "user", origin: "created",
    currentVersion: "0.1.0",
    versions: [{ version: "0.1.0", changelog: "Created", updatedAt: nowIso() }],
    compatibility: "opencode-v2", dependencies: [], validationStatus: "draft",
    lastUpdatedAt: nowIso(), status: "draft", relatedSkills: [], managed: false,
  });
  writeLibraryRegistry(reg, root);
  console.log(`Skill "${id}" created as a draft in the shared library (${libDir}).`);
  const projectDir = findTutrexProject(process.cwd());
  if (has(ctx, "install") || (projectDir && has(ctx, "project"))) {
    if (!projectDir) throw new TutrexError("--install needs a TUTREX project directory", "E_USAGE", EXIT.USAGE);
    installSkillIntoProject(projectDir, id, path.join(libDir, "current"), { version: "0.1.0", origin: "library", managed: false, status: "draft" });
    console.log(`Installed into ${path.join(projectDir, ".opencode", "skills", id)} as user-owned.`);
  }
}

export function cmdSkillsImport(ctx: CmdCtx): void {
  const src = path.resolve(requireArg(ctx, 0, "source directory with SKILL.md"));
  if (!fs.existsSync(path.join(src, "SKILL.md"))) throw new TutrexError(`no SKILL.md found in ${src}`, "E_NOT_FOUND");
  const id = opt(ctx, "id") ?? slugSkillId(path.basename(src));
  if (!skillIdValid(id)) throw new TutrexError(`invalid skill id "${id}"`, "E_VALIDATION");
  const validation = validateSkillDir(src, id);
  if (validation.errors.length && !has(ctx, "force")) {
    throw new TutrexError(`import blocked: skill failed validation (${validation.errors.join("; ")}). Fix the skill or pass --force.`, "E_VALIDATION");
  }
  const root = globalLibraryRoot();
  const libDir = librarySkillDir(id, root);
  if (fs.existsSync(libDir) && !has(ctx, "force")) throw new TutrexError(`skill "${id}" already exists in the shared library; use \`tutrex skills update --from ${src}\``, "E_CONFLICT", EXIT.CONFLICT);
  const versionDir = path.join(libDir, "versions", "0.1.0");
  fs.mkdirSync(libDir, { recursive: true });
  copyDir(src, versionDir);
  copyDir(versionDir, path.join(libDir, "current"));
  const text = fs.readFileSync(path.join(src, "SKILL.md"), "utf8");
  const { data } = parseFrontmatter(text);
  const reg = readLibraryRegistry(root);
  const entry: SkillRegistryEntry = {
    id,
    name: typeof data.name === "string" ? data.name : id,
    description: typeof data.description === "string" ? data.description : "",
    category: opt(ctx, "category") ?? "imported",
    owner: "user", origin: "local-import",
    sourceUrlOrPath: src,
    currentVersion: "0.1.0",
    versions: [{ version: "0.1.0", changelog: `Imported from ${src} (validation: ${validation.errors.length} errors, ${validation.warnings.length} warnings)`, updatedAt: nowIso() }],
    compatibility: "opencode-v2", dependencies: [], validationStatus: validation.errors.length ? "failed" : "imported-unreviewed",
    lastUpdatedAt: nowIso(), status: validation.errors.length ? "draft" : "experimental", relatedSkills: [], managed: false,
  };
  const idx = reg.skills.findIndex((s) => s.id === id);
  if (idx >= 0) reg.skills[idx] = entry; else reg.skills.push(entry);
  writeLibraryRegistry(reg, root);
  console.log(`Imported skill "${id}" into the shared library as ${entry.status} (validation: ${validation.errors.length} errors, ${validation.warnings.length} warnings). Nothing was activated in any project yet.`);
  for (const w of validation.warnings) console.log(`- warning: ${w}`);
}

export function cmdSkillsAdd(ctx: CmdCtx): void {
  const projectDir = projectOrThrow();
  const id = requireArg(ctx, 0, "skill id");
  const fromDir = opt(ctx, "from");
  const sourceDir = fromDir ? path.resolve(fromDir) : path.join(librarySkillDir(id), "current");
  if (!fs.existsSync(path.join(sourceDir, "SKILL.md"))) {
    throw new TutrexError(`skill "${id}" not found in the shared library (looked in ${sourceDir}). Try \`tutrex skills search ${id}\` or \`tutrex skills import <dir>\` first.`, "E_NOT_FOUND");
  }
  const validation = validateSkillDir(sourceDir, id);
  if (validation.errors.length && !has(ctx, "force")) {
    throw new TutrexError(`refusing to install "${id}": validation errors (${validation.errors.join("; ")}). Fix them or pass --force.`, "E_VALIDATION");
  }
  const reg = readLibraryRegistry();
  const libEntry = findSkillEntry(reg, id);
  const version = libEntry?.currentVersion ?? "0.1.0";
  const installed = installSkillIntoProject(projectDir, id, sourceDir, {
    version, origin: fromDir ? `local:${sourceDir}` : "library", managed: libEntry?.managed ?? false, force: has(ctx, "force"),
    status: libEntry?.status ?? "experimental",
  });
  const p = openProject(projectDir);
  try {
    p.store.recordEvent("CheckpointCreated", { skillInstalled: id, version });
    exportProjectState(p);
  } finally { p.store.close(); }
  console.log(`Skill "${id}" v${installed.version} installed into this project (user files elsewhere are untouched).`);
}

function resolveSkillTargets(ctx: CmdCtx): Array<{ id: string; dir: string }> {
  const arg = pos(ctx, 0);
  if (arg) {
    const asDir = path.resolve(arg);
    if (fs.existsSync(path.join(asDir, "SKILL.md"))) return [{ id: opt(ctx, "id") ?? path.basename(asDir), dir: asDir }];
    const projectDir = findTutrexProject(process.cwd());
    const libDir = path.join(librarySkillDir(arg), "current");
    if (projectDir && fs.existsSync(path.join(projectDir, ".opencode", "skills", arg))) {
      return [{ id: arg, dir: path.join(projectDir, ".opencode", "skills", arg) }];
    }
    if (fs.existsSync(path.join(libDir, "SKILL.md"))) return [{ id: arg, dir: libDir }];
    throw new TutrexError(`skill "${arg}" not found (project, library, or directory path)`, "E_NOT_FOUND");
  }
  const projectDir = findTutrexProject(process.cwd());
  if (!projectDir) throw new TutrexError("specify a skill id or SKILL.md directory", "E_USAGE", EXIT.USAGE);
  const skillsRoot = path.join(projectDir, ".opencode", "skills");
  if (!fs.existsSync(skillsRoot)) return [];
  return fs.readdirSync(skillsRoot, { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(skillsRoot, e.name, "SKILL.md")))
    .map((e) => ({ id: e.name, dir: path.join(skillsRoot, e.name) }));
}

export function cmdSkillsValidate(ctx: CmdCtx): void {
  const targets = resolveSkillTargets(ctx);
  const results = targets.map((t) => validateSkillDir(t.dir, t.id));
  if (ctx.json) { print(ctx, "", results); return; }
  let failed = false;
  for (const r of results) {
    const status = r.errors.length ? "ERROR" : "ok";
    if (r.errors.length) failed = true;
    console.log(`- ${r.id}: ${status} (${r.bytes} bytes body)`);
    for (const e of r.errors) console.log(`  error: ${e}`);
    for (const w of r.warnings) console.log(`  warning: ${w}`);
  }
  if (!targets.length) console.log("No skills found to validate.");
  if (failed) process.exitCode = 1;
}

export function cmdSkillsTest(ctx: CmdCtx): void {
  const targets = resolveSkillTargets(ctx);
  const results = targets.map((t) => runSkillTests(t.dir, t.id));
  if (ctx.json) { print(ctx, "", results); return; }
  let failed = false;
  for (const r of results) {
    if (r.failed) failed = true;
    console.log(`- ${r.id}: ${r.passed} passed, ${r.failed} failed`);
    for (const f of r.failures) console.log(`  fail: ${f}`);
    for (const n of r.notes) console.log(`  note: ${n}`);
  }
  if (!targets.length) console.log("No skills found to test.");
  if (failed) process.exitCode = 1;
}

export function cmdSkillsDiff(ctx: CmdCtx): void {
  const id = requireArg(ctx, 0, "skill id");
  const fromRaw = opt(ctx, "from") ?? ctx.args[1];
  if (!fromRaw) throw new TutrexError("skills diff requires --from <new version dir>", "E_USAGE", EXIT.USAGE);
  const fromDir = path.resolve(fromRaw);
  const projectDir = projectOrThrow();
  const currentDir = path.join(projectDir, ".opencode", "skills", id);
  if (!fs.existsSync(path.join(currentDir, "SKILL.md"))) throw new TutrexError(`skill "${id}" is not installed in this project`, "E_NOT_FOUND");
  if (!fs.existsSync(path.join(fromDir, "SKILL.md"))) throw new TutrexError(`no SKILL.md in ${fromDir}`, "E_NOT_FOUND");
  const changes = changedFiles(currentDir, fromDir);
  const lineDiff = (file: string) => {
    const oldLines = fs.readFileSync(path.join(currentDir, file), "utf8").split(/\r?\n/);
    const newLines = fs.readFileSync(path.join(fromDir, file), "utf8").split(/\r?\n/);
    const oldSet = new Set(oldLines);
    const newSet = new Set(newLines);
    const removed = oldLines.filter((l) => !newSet.has(l)).slice(0, 30);
    const added = newLines.filter((l) => !oldSet.has(l)).slice(0, 30);
    return { removed, added };
  };
  const data = { id, ...changes, skillDiff: fs.existsSync(path.join(fromDir, "SKILL.md")) ? lineDiff("SKILL.md") : null };
  if (ctx.json) { print(ctx, "", data); return; }
  console.log(`Skill improvement diff for "${id}" (reviewable proposal — nothing activated yet):`);
  console.log(`- added files: ${changes.added.join(", ") || "(none)"}`);
  console.log(`- removed files: ${changes.removed.join(", ") || "(none)"}`);
  console.log(`- changed files: ${changes.changed.join(", ") || "(none)"}`);
  if (data.skillDiff) {
    for (const l of data.skillDiff.removed) console.log(`- ${redactSecrets(l).slice(0, 160)}`);
    for (const l of data.skillDiff.added) console.log(`+ ${redactSecrets(l).slice(0, 160)}`);
  }
  console.log("Next: run `tutrex skills test` on the proposed dir, then `tutrex skills update " + id + " --from <dir>` only after approving.");
}

export function cmdSkillsUpdate(ctx: CmdCtx): void {
  const projectDir = projectOrThrow();
  const id = requireArg(ctx, 0, "skill id");
  const fromDir = opt(ctx, "from") ? path.resolve(opt(ctx, "from") as string) : path.join(librarySkillDir(id), "current");
  if (!fs.existsSync(path.join(fromDir, "SKILL.md"))) throw new TutrexError(`no SKILL.md in ${fromDir}`, "E_NOT_FOUND");
  const validation = validateSkillDir(fromDir, id);
  if (validation.errors.length) throw new TutrexError(`update blocked: proposed skill has validation errors (${validation.errors.join("; ")})`, "E_VALIDATION");
  const tests = runSkillTests(fromDir, id);
  if (tests.failed > 0 && !has(ctx, "force")) {
    throw new TutrexError(`update blocked: proposed skill fails ${tests.failed} test(s) (${tests.failures.join("; ")}). A newer skill is not automatically a better skill.`, "E_VALIDATION");
  }
  const projectInstalled = readProjectSkills(projectDir).installed.find((s) => s.id === id);
  const currentVersion = projectInstalled?.version ?? "0.1.0";
  const newVersion = bumpPatch(currentVersion);
  const libDir = librarySkillDir(id);
  const destProject = path.join(projectDir, ".opencode", "skills", id);
  // Preserve previous version in the library for rollback before touching the active copy.
  if (fs.existsSync(path.join(destProject, "SKILL.md"))) {
    const preserveDir = path.join(libDir, "versions", currentVersion);
    fs.mkdirSync(path.join(libDir, "versions"), { recursive: true });
    if (!fs.existsSync(path.join(preserveDir, "SKILL.md"))) copyDir(destProject, preserveDir);
  }
  const newVersionDir = path.join(libDir, "versions", newVersion);
  fs.mkdirSync(path.join(libDir, "versions"), { recursive: true });
  copyDir(fromDir, newVersionDir);
  copyDir(fromDir, path.join(libDir, "current"));
  const targetStatus = has(ctx, "stable") && tests.failed === 0 ? "stable" : tests.failed === 0 ? "validated" : "experimental";
  const installed = installSkillIntoProject(projectDir, id, fromDir, {
    version: newVersion, origin: `library:${newVersion}`, managed: projectInstalled?.managed ?? false, force: true, status: targetStatus,
  });
  const reg = readLibraryRegistry();
  const libEntry = findSkillEntry(reg, id);
  const changeNote = opt(ctx, "change") ?? opt(ctx, "changelog") ?? "Updated via tutrex skills update";
  if (!libEntry) {
    reg.skills.push({
      id, name: validation.name ?? id, description: validation.description ?? "",
      category: "user", owner: "user", origin: "local-update", currentVersion: newVersion,
      versions: [{ version: newVersion, changelog: changeNote, updatedAt: nowIso(), tests: { passed: tests.passed, failed: tests.failed } }],
      compatibility: "opencode-v2", dependencies: [], validationStatus: "validated",
      testResults: { passed: tests.passed, failed: tests.failed }, lastUpdatedAt: nowIso(),
      status: targetStatus as SkillRegistryEntry["status"], relatedSkills: [], managed: false,
    });
  } else {
    libEntry.currentVersion = newVersion;
    libEntry.versions = [...libEntry.versions, { version: newVersion, changelog: changeNote, updatedAt: nowIso(), tests: { passed: tests.passed, failed: tests.failed } }];
    libEntry.status = targetStatus as SkillRegistryEntry["status"];
    libEntry.testResults = { passed: tests.passed, failed: tests.failed };
    libEntry.lastUpdatedAt = nowIso();
  }
  writeLibraryRegistry(reg);
  const p = openProject(projectDir);
  try {
    p.store.recordEvent("CheckpointCreated", { skillUpdated: id, from: currentVersion, to: newVersion, tests: `${tests.passed}/${tests.passed + tests.failed}` });
    exportProjectState(p);
  } finally { p.store.close(); }
  console.log(`Skill "${id}" updated ${currentVersion} -> ${newVersion} (status ${targetStatus}, tests ${tests.passed} passed / ${tests.failed} failed). Previous version kept for rollback: \`tutrex skills rollback ${id}\`.`);
  void installed;
}

export function cmdSkillsRollback(ctx: CmdCtx): void {
  const projectDir = projectOrThrow();
  const id = requireArg(ctx, 0, "skill id");
  const reg = readLibraryRegistry();
  const entry = findSkillEntry(reg, id);
  const installed = readProjectSkills(projectDir).installed.find((s) => s.id === id);
  const versions = entry?.versions.map((v) => v.version) ?? [];
  const to = opt(ctx, "to") ?? [...versions].reverse().find((v) => v !== installed?.version) ?? versions[versions.length - 2];
  if (!to) throw new TutrexError(`no earlier version of "${id}" is preserved in the library`, "E_NOT_FOUND");
  const sourceDir = path.join(librarySkillDir(id), "versions", to);
  if (!fs.existsSync(path.join(sourceDir, "SKILL.md"))) {
    throw new TutrexError(`preserved version ${to} of "${id}" not found in the library (${sourceDir})`, "E_NOT_FOUND");
  }
  installSkillIntoProject(projectDir, id, sourceDir, {
    version: to, origin: `library:${to}`, managed: installed?.managed ?? false, force: true, status: "validated",
  });
  const libEntry = findSkillEntry(readLibraryRegistry(), id);
  if (libEntry) {
    libEntry.currentVersion = to;
    writeLibraryRegistry({ schemaVersion: 1, skills: readLibraryRegistry().skills.map((s) => (s.id === id ? libEntry : s)) });
  }
  const p = openProject(projectDir);
  try {
    p.store.recordEvent("CheckpointCreated", { skillRolledBack: id, to });
    exportProjectState(p);
  } finally { p.store.close(); }
  console.log(`Skill "${id}" rolled back to v${to}.`);
}

export { SKILL_STATUSES, slugify };
