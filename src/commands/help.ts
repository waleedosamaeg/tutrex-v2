import * as fs from "node:fs";
import * as path from "node:path";
import { TutrexError, EXIT } from "../errors.js";
import { withProject, opt, has, pos, print, type CmdCtx } from "./common.js";
import { currentNextActions } from "../state/project.js";
import { computeHelp, renderHelpText, PHASE_ORDER, type CustomCommand } from "../help.js";

/** Discover user/bundled slash commands actually present on disk. */
export function discoverCustomCommands(projectDir: string): CustomCommand[] {
  const root = path.join(projectDir, ".opencode", "commands");
  const found: CustomCommand[] = [];
  const walk = (dir: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && entry.name.endsWith(".md")) {
        const rel = path.relative(root, full).slice(0, -3).split(path.sep).join("/");
        let description: string | undefined;
        try {
          const head = fs.readFileSync(full, "utf8").slice(0, 4000);
          const m = head.match(/^description:\s*(.+)$/m);
          if (m) description = m[1].trim().replace(/^["']|["']$/g, "");
        } catch {
          description = undefined;
        }
        found.push({ name: rel, description });
      }
    }
  };
  walk(root);
  return found;
}

export function cmdHelp(ctx: CmdCtx): void {
  // `--all` may arrive as a boolean flag (--all at the end) or, when a topic
  // follows it (--all recon), parseArgv stores the topic as its value.
  let topic = pos(ctx, 0);
  if (has(ctx, "all")) {
    const v = opt(ctx, "all");
    if (v && v !== "true" && !topic) topic = v;
  }
  const all = has(ctx, "all") || has(ctx, "full");
  withProject((p) => {
    const next = currentNextActions(p);
    const phase = ((p.store.getDoc("methodology") as { phase?: string } | null)?.phase)
      ?? p.store.getMeta("phase") ?? "setup";
    const learning = (p.store.getDoc<{ project?: { enabled?: boolean } }>("learning")?.project?.enabled) ?? false;
    const result = computeHelp(
      {
        phase,
        authorizationStatus: p.scope.authorization.status,
        stopped: p.store.isStopped(),
        learningMode: learning === true,
        openConflicts: p.store.listConflicts("open").length,
        tasksCompleted: next.completed.length,
        tasksOpen: next.outstanding.length,
        nextRecommended: next.recommended,
        nextRationale: next.rationale,
        missingPrerequisites: next.missingPrerequisites,
        hardBlockers: next.hardBlockers,
        customCommands: discoverCustomCommands(p.projectDir),
      },
      { topic, all },
    );
    if (result.kind === "unknown") {
      throw new TutrexError(
        `unknown help topic "${result.topic}". Valid phases: ${PHASE_ORDER.join(", ")}; ` +
        `valid commands: run \`tutrex help --all\`${result.suggestions.length ? `; did you mean: ${result.suggestions.join(", ")}` : ""}.`,
        "E_USAGE",
        EXIT.USAGE,
      );
    }
    if (ctx.json) print(ctx, "", result);
    else console.log(renderHelpText(result));
  });
}
