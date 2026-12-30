// @ts-nocheck
/**
 * TUTREX journal plugin (best-effort).
 *
 * Registers the OpenCode session with the TUTREX coordination store on first
 * prompt, checkpoints durable project state before compaction summaries, and
 * journals shell-tool failures. Correctness of TUTREX memory NEVER depends on
 * this plugin: every action is also available via the tutrex CLI and the
 * /checkpoint, /status, /resume commands, and AGENTS.md recovery protocol.
 * All failures are swallowed — a plugin problem must never break a session.
 */
import { spawnSync } from "node:child_process";

function tutrexBin() {
  return process.env.TUTREX_BIN || "tutrex";
}

function runTutrex(args, cwd, timeoutMs = 15000) {
  try {
    const res = spawnSync(tutrexBin(), args, {
      cwd,
      encoding: "utf8",
      shell: false,
      timeout: timeoutMs,
      stdio: ["ignore", "pipe", "pipe"],
    });
    return res.status === 0;
  } catch {
    return false;
  }
}

export default {
  id: "tutrex-journal",
  async setup(ctx) {
    const cwd = ctx?.location?.directory;
    if (!cwd) return undefined;
    const seenSessions = new Set();

    try {
      await ctx.session.hook("prompt", (event) => {
        try {
          const sessionID = event?.sessionID;
          if (sessionID && !seenSessions.has(sessionID)) {
            seenSessions.add(sessionID);
            runTutrex(
              ["sessions", "register", "--session-id", String(sessionID), "--agent", "tutrex"],
              cwd,
              15000,
            );
          }
        } catch {
          /* best-effort only */
        }
      });
    } catch {
      /* hook unavailable in this runtime: CLI recovery still works */
    }

    try {
      await ctx.session.hook("compaction", () => {
        // Durable pre-compaction checkpoint: snapshot + journals + DB backup,
        // written through the CLI (never dependent on the summary itself).
        runTutrex(["checkpoint", "--note", "pre-compaction checkpoint (plugin)"], cwd, 60000);
      });
    } catch {
      /* ignore */
    }

    try {
      await ctx.tool.hook("execute.after", (event) => {
        try {
          if (event?.tool === "shell" && event?.status === "error") {
            runTutrex(
              ["journal", "append", "--type", "ExecutionFailed", "--summary", "shell tool execution failed (details in session transcript; command text intentionally not persisted)"],
              cwd,
              10000,
            );
          }
        } catch {
          /* ignore */
        }
      });
    } catch {
      /* ignore */
    }

    return undefined;
  },
};
