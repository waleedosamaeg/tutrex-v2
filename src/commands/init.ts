import * as fs from "node:fs";
import * as path from "node:path";
import { TutrexError, EXIT, slugify, nowIso, newId } from "../errors.js";
import { atomicWriteFile, backupFile, sha256, writeJsonFile } from "../atomic.js";
import { tutrexDir, templatesDir, userDataRoot } from "../paths.js";
import { tutrexVersion, TEMPLATE_VERSION, SCHEMA_VERSION, OPENCODE_DOCS_URL } from "../version.js";
import { detectPlatform } from "../platform.js";
import { askLine, opt, has, pos, type CmdCtx } from "./common.js";
import { Store } from "../state/store.js";
import { openProject, exportProjectState } from "../state/project.js";
import { seedCoverage, emptyApplicationMap } from "../intel.js";
import { seedKnowledge } from "../knowledge.js";
import { defaultOutputPreferences, defaultKnowledgeDoc, defaultGlossaryDoc } from "../output.js";
import { defaultLearningDoc } from "../learning.js";
import { seedGlobalLibrary, readProjectSkills, writeProjectSkills } from "../skills/library.js";

interface ManifestFile {
  path: string;
  type: "managed" | "seed" | "user";
  version: string;
  checksum: string;
}

interface Manifest {
  schemaVersion: number;
  tutrexVersion: string;
  templateVersion: string;
  createdAt: string;
  updatedAt: string;
  project: { projectId: string; name: string; slug: string; objective: string; learningModeDefault: boolean; initialPhase: string };
  files: ManifestFile[];
}

function walkTemplates(dir: string, base = dir, acc: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkTemplates(full, base, acc);
    else if (entry.isFile()) acc.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return acc.sort();
}

function renderTemplate(text: string, vars: Record<string, string>, relPath = ""): string {
  let out = text;
  const isYaml = relPath.endsWith(".yaml") || relPath.endsWith(".yml");
  for (const [k, v] of Object.entries(vars)) {
    // Values landing inside double-quoted YAML strings must be escaped.
    const value = isYaml ? v.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n") : v;
    out = out.split(`{{${k}}}`).join(value);
  }
  return out;
}

export async function runInit(ctx: CmdCtx): Promise<void> {
  const interactive = process.stdin.isTTY && !has(ctx, "yes") && !has(ctx, "non-interactive");
  let nameArg = pos(ctx, 0);
  const dirOpt = opt(ctx, "dir");
  let targetDir: string;
  if (dirOpt) {
    targetDir = path.resolve(dirOpt);
    if (!nameArg) nameArg = path.basename(targetDir);
  } else if (nameArg) {
    targetDir = path.resolve(process.cwd(), nameArg);
  } else {
    targetDir = process.cwd();
    nameArg = path.basename(targetDir);
  }
  let learning = has(ctx, "learning");
  if (has(ctx, "no-learning")) learning = false;
  if (interactive) {
    nameArg = await askLine(`Project name [${nameArg}]: `, nameArg);
    const ans = await askLine("Enable Learning Mode by default? (OFF recommended) [y/N]: ", "n");
    learning = /^y/i.test(ans);
  }
  // A path-like argument ("…/my pentest", "C:\\…\\proj") names a directory;
  // the display name is its final component.
  const trimmedArg = nameArg.trim();
  const projectName = /[\\/]/.test(trimmedArg)
    ? path.basename(trimmedArg.replace(/[\\/]+$/, "")) || "TUTREX Project"
    : trimmedArg || "TUTREX Project";
  const slug = slugify(projectName);
  const projectId = newId("prj");

  fs.mkdirSync(targetDir, { recursive: true });
  const manifestPath = path.join(tutrexDir(targetDir), "manifest.json");
  const existingManifest: Manifest | null = fs.existsSync(manifestPath)
    ? (JSON.parse(fs.readFileSync(manifestPath, "utf8")) as Manifest)
    : null;
  const reuseProjectId = existingManifest?.project?.projectId ?? projectId;

  const tutrexSubdirs = ["state", "journal", "checkpoints", "plans", "findings", "evidence", "reports", "learning", "coordination", "backups"];
  for (const d of tutrexSubdirs) fs.mkdirSync(path.join(tutrexDir(targetDir), d), { recursive: true });
  fs.mkdirSync(path.join(targetDir, "custom"), { recursive: true });

  const vars: Record<string, string> = {
    PROJECT_NAME: projectName,
    PROJECT_SLUG: slug,
    PROJECT_ID: reuseProjectId,
    OBJECTIVE: opt(ctx, "objective") ?? "Web application security assessment (authorized scope only)",
    LEARNING_MODE: learning ? "true" : "false",
    SCHEMA_VERSION: String(SCHEMA_VERSION),
    TEMPLATE_VERSION,
    TUTREX_VERSION: tutrexVersion(),
    CREATED_AT: nowIso(),
  };

  const tplDir = templatesDir();
  if (!fs.existsSync(tplDir)) throw new TutrexError(`workspace templates not found at ${tplDir} — the installation appears incomplete`, "E_INSTALL");
  const templateFiles = walkTemplates(tplDir);

  const prevByPath = new Map((existingManifest?.files ?? []).map((f) => [f.path, f]));
  interface Planned { rel: string; dest: string; content: string; type: ManifestFile["type"]; action: "write" | "keep-seed" | "claim" }
  const planned: Planned[] = [];
  const conflicts: string[] = [];
  const seedPrefixes = [".tutrex/scope.yaml", ".tutrex/project.yaml", ".tutrex/tool-registry.yaml"];

  for (const rel of templateFiles) {
    const dest = path.join(targetDir, ...rel.split("/"));
    const raw = fs.readFileSync(path.join(tplDir, ...rel.split("/")), "utf8");
    const content = renderTemplate(raw, vars, rel);
    const isSeed = seedPrefixes.includes(rel);
    if (isSeed && fs.existsSync(dest)) {
      planned.push({ rel, dest, content, type: "seed", action: "keep-seed" });
      continue;
    }
    if (!fs.existsSync(dest)) {
      planned.push({ rel, dest, content, type: "managed", action: "write" });
      continue;
    }
    const existingText = fs.readFileSync(dest, "utf8");
    if (existingText === content) {
      planned.push({ rel, dest, content, type: "managed", action: "claim" });
      continue;
    }
    const prev = prevByPath.get(rel);
    if (prev) {
      planned.push({ rel, dest, content, type: "managed", action: "write" });
      continue;
    }
    conflicts.push(rel);
  }
  if (conflicts.length && !has(ctx, "force")) {
    throw new TutrexError(
      `refusing to initialize: ${conflicts.length} pre-existing file(s) conflict with TUTREX-managed paths and are not registered in a TUTREX manifest:\n${conflicts.slice(0, 20).map((c) => `  - ${c}`).join("\n")}\nMove them aside, initialize in an empty/new directory, or re-run with --force (conflicting files are backed up first).`,
      "E_CONFLICT", EXIT.CONFLICT,
    );
  }

  const created: string[] = [];
  const updated: string[] = [];
  const preserved: string[] = [];
  const backups: string[] = [];
  const files: ManifestFile[] = [];
  const prevEntries = new Map((existingManifest?.files ?? []).map((f) => [f.path, f]));

  for (const plan of planned) {
    if (plan.action === "keep-seed") {
      preserved.push(plan.rel);
      const existing = prevEntries.get(plan.rel);
      files.push(existing ?? { path: plan.rel, type: "seed", version: TEMPLATE_VERSION, checksum: sha256(fs.readFileSync(plan.dest, "utf8")) });
      continue;
    }
    if (plan.action === "claim") {
      files.push({ path: plan.rel, type: "managed", version: TEMPLATE_VERSION, checksum: sha256(plan.content) });
      continue;
    }
    const existed = fs.existsSync(plan.dest);
    if (existed) {
      const prev = prevEntries.get(plan.rel);
      const existingHash = sha256(fs.readFileSync(plan.dest, "utf8"));
      if (prev && existingHash !== prev.checksum) {
        const bak = backupFile(plan.dest, path.join(tutrexDir(targetDir), "backups"));
        if (bak) backups.push(path.relative(targetDir, bak));
        updated.push(`${plan.rel} (modified managed file backed up)`);
      } else if (has(ctx, "force") && prevEntries.get(plan.rel) === undefined) {
        const bak = backupFile(plan.dest, path.join(tutrexDir(targetDir), "backups"));
        if (bak) backups.push(path.relative(targetDir, bak));
        updated.push(`${plan.rel} (force overwrite, backed up)`);
      } else {
        updated.push(plan.rel);
      }
    } else {
      created.push(plan.rel);
    }
    atomicWriteFile(plan.dest, plan.content);
    files.push({ path: plan.rel, type: "managed", version: TEMPLATE_VERSION, checksum: sha256(plan.content) });
  }
  // Preserve manifest entries for files no longer in the template (user-deleted managed files stay tracked as history).
  for (const [p, entry] of prevEntries) {
    if (!files.some((f) => f.path === p) && !conflicts.includes(p)) files.push(entry);
  }

  // Seed the coordination database on first init (never reset an existing one).
  const dbPath = path.join(tutrexDir(targetDir), "coordination", "coordination.db");
  const firstInit = !fs.existsSync(dbPath);
  {
    const store = new Store(targetDir).open();
    try {
      if (!store.getMeta("project_id")) store.setMeta("project_id", reuseProjectId);
      if (!store.getMeta("phase")) store.setMeta("phase", "setup");
      if (firstInit) {
        store.transaction(() => {
          store.putDoc("methodology", {
            objective: vars.OBJECTIVE,
            phase: "setup",
            phases: [
              { id: "setup", name: "Authorization & scope", status: "active", exitCriteria: "authorization granted with authorized assets" },
              { id: "recon", name: "Reconnaissance (passive first)", status: "pending" },
              { id: "mapping", name: "Application mapping", status: "pending" },
              { id: "assessment", name: "Assessment (hypothesis-driven)", status: "pending" },
              { id: "validation", name: "Finding validation", status: "pending" },
              { id: "reporting", name: "Reporting", status: "pending" },
              { id: "retest", name: "Retest", status: "pending" },
            ],
            decisions: [],
          });
          store.putDoc("applicationMap", emptyApplicationMap());
          store.putDoc("hypotheses", []);
          store.putDoc("coverage", seedCoverage());
          store.putDoc("knowledge", seedKnowledge());
          store.putDoc("learning", { ...defaultLearningDoc(), project: { enabled: learning, updatedAt: nowIso() } });
          store.putDoc("output", defaultOutputPreferences());
          store.putDoc("outputKnowledge", defaultKnowledgeDoc());
          store.putDoc("outputGlossary", defaultGlossaryDoc());
          store.putDoc("tools", { statuses: {}, updatedAt: nowIso() });
          store.recordEventTx("CheckpointCreated", { note: "workspace initialized", projectId: reuseProjectId, learningModeDefault: learning });
        });
      }
      // Existing projects upgraded by re-init gain Output Intelligence
      // defaults without touching any existing preference/record data.
      if (!store.getDoc("output")) store.putDoc("output", defaultOutputPreferences());
      if (!store.getDoc("outputKnowledge")) store.putDoc("outputKnowledge", defaultKnowledgeDoc());
      if (!store.getDoc("outputGlossary")) store.putDoc("outputGlossary", defaultGlossaryDoc());
    } finally {
      store.close();
    }
  }

  // Project skill registry from template skills (only registers; files already written).
  const skillsRoot = path.join(targetDir, ".opencode", "skills");
  const registered = readProjectSkills(targetDir);
  const registeredIds = new Set(registered.installed.map((s) => s.id));
  for (const skillDir of fs.existsSync(skillsRoot) ? fs.readdirSync(skillsRoot, { withFileTypes: true }) : []) {
    if (!skillDir.isDirectory() || registeredIds.has(skillDir.name)) continue;
    const skillMd = path.join(skillsRoot, skillDir.name, "SKILL.md");
    if (!fs.existsSync(skillMd)) continue;
    registered.installed.push({
      id: skillDir.name, version: TEMPLATE_VERSION, origin: "tutrex-template",
      managed: true, checksum: sha256(fs.readFileSync(skillMd, "utf8")), installedAt: nowIso(), status: "stable",
    });
  }
  writeProjectSkills(targetDir, registered);

  const manifest: Manifest = {
    schemaVersion: SCHEMA_VERSION,
    tutrexVersion: tutrexVersion(),
    templateVersion: TEMPLATE_VERSION,
    createdAt: existingManifest?.createdAt ?? nowIso(),
    updatedAt: nowIso(),
    project: {
      projectId: reuseProjectId,
      name: existingManifest?.project?.name ?? projectName,
      slug,
      objective: existingManifest?.project?.objective ?? vars.OBJECTIVE,
      learningModeDefault: existingManifest?.project?.learningModeDefault ?? learning,
      initialPhase: "setup",
    },
    files,
  };
  writeJsonFile(manifestPath, manifest);

  // Seed the shared global Skills library (never overwrites existing user skills).
  const { seeded } = seedGlobalLibrary(path.join(tplDir, ".opencode", "skills"));

  // Export initial canonical snapshot/status/journal...
  const ctxProject = openProject(targetDir);
  try {
    exportProjectState(ctxProject);
  } finally {
    ctxProject.store.close();
  }

  const platform = detectPlatform({ checkOpenCode: true });
  const lines = [
    `${existingManifest ? "TUTREX workspace updated" : "TUTREX workspace initialized"}: ${targetDir}`,
    "",
    `Project: ${projectName} (${reuseProjectId})`,
    `Learning Mode: ${learning ? "ON (project default)" : "OFF (default) — enable anytime with /learning-on or tutrex learning set"}`,
    `Files: ${created.length} created, ${updated.length} updated, ${preserved.length} preserved`,
  ];
  if (backups.length) lines.push(`Backups (${backups.length}): ${backups.slice(0, 5).join(", ")}`);
  if (seeded.length) lines.push(`Global Skills library seeded with ${seeded.length} skills at ${userDataRoot()}/skills-library`);
  lines.push("");
  lines.push("Environment readiness:");
  lines.push(`- Platform: ${platform.osLabel} ${platform.arch}${platform.isWSL ? " (WSL)" : ""}${platform.isKali ? " (Kali)" : ""} · shell ${platform.shell.name} · Node ${platform.node.version}`);
  lines.push(platform.opencode.found
    ? `- OpenCode: found (${platform.opencode.version ?? "version unknown"}) at ${platform.opencode.path}`
    : `- OpenCode: NOT found — TUTREX works without it. Install from the official docs when ready: ${OPENCODE_DOCS_URL}`);
  lines.push("- No scans were started and no tools were installed during initialization.");
  lines.push("");
  lines.push("Next steps:");
  lines.push(`  cd ${path.relative(process.cwd(), targetDir) || "."}`);
  lines.push("  opencode");
  lines.push("Then try /status, /next, or /resume inside OpenCode. Set authorization in .tutrex/scope.yaml before any active testing.");
  console.log(lines.join("\n"));
}
