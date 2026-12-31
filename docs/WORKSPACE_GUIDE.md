# Workspace Guide

`tutrex init <name>` (or `tutrex init` in the current directory) generates:

```
my-pentest-project/
├── README.md                  # project overview + quick start
├── AGENTS.md                  # primary Agent instructions + recovery protocol
├── AGENT_COMPATIBILITY.md     # how any harness should read this workspace
├── opencode.jsonc             # OpenCode V2 config (no model hardcoded)
├── .gitignore                 # secrets + raw evidence excluded
├── .opencode/
│   ├── agents/                # tutrex (primary), methodology-planner,
│   │                          # learning-tutor, quality-reviewer (subagents)
│   ├── commands/              # 25 slash commands (see below)
│   ├── skills/                # 18 bundled skills (+ your own, preserved)
│   └── plugins/tutrex.ts      # best-effort session/compaction journaling
├── .tutrex/
│   ├── manifest.json          # ownership + checksums of generated files
│   ├── project.yaml           # project identity/objective/learning default
│   ├── scope.yaml             # authorization + scope (seed: pending, empty)
│   ├── tool-registry.yaml     # project tool definitions (catalog merged in)
│   ├── skill-registry.json    # installed skills + versions
│   ├── coordination/          # coordination.db (canonical state, git-ignored)
│   ├── state/                 # project-state.json, CURRENT_STATUS.md, NEXT_ACTIONS.md
│   ├── journal/               # execution-log.jsonl, coordination-log.jsonl
│   ├── checkpoints/           # timestamped DB + snapshot backups
│   ├── plans/ findings/ evidence/ reports/ learning/
│   └── backups/               # pre-update backups of modified managed files
└── custom/                    # your extension area (never touched by updates)
```

## OpenCode commands generated

`/help` `/status` `/next` `/checkpoint` `/resume` `/chains` `/context`
`/start-recon` `/review-methodology` `/explain-last` `/teach` `/teach-back`
`/study` `/output` `/learning-on` `/learning-off`
`/sessions` `/session-status` `/project-tasks` `/handoff` `/improve-skill`
`/find-skill` `/create-skill` `/review-skill` `/test-skill`

`/help` is contextual: it reports the current phase, authorization, and
tasks, then lists commands available now, blocked (with the reason), and
reserved for later phases. `/help <command>`, `/help <phase>`, and
`/help --all` narrow or widen it. `tutrex --help` remains the static CLI
reference.

Each command is a real prompt template driving the `tutrex` CLI (see
`docs/CLI_REFERENCE.md`); none is decorative.

## Re-running init (updates)

Re-running `tutrex init` in an existing TUTREX workspace safely refreshes
managed files:

- Unmodified managed files update in place.
- Locally modified managed files are **backed up** to `.tutrex/backups/`
  before being refreshed (never silently lost).
- User-owned files (your Skills/Commands/Agents, anything under `custom/`,
  seed YAML you edited such as `scope.yaml`) are preserved.
- Project state (database, findings, tasks, journals) is never reset.
- In a foreign non-empty directory whose files collide with managed paths,
  init refuses and lists conflicts (use `--force` only knowingly; colliding
  files are backed up first).

Ownership and checksums live in `.tutrex/manifest.json`
(`managed` / `seed` / `user` entries).

## First steps in a new workspace

1. `cd <project> && opencode`
2. `/resume` (or the Agent does this automatically per AGENTS.md)
3. Record authorization + authorized assets in `.tutrex/scope.yaml`
   (or via `tutrex scope set-authorization/add`), then `tutrex scope validate`.
4. `/next` for the recommended first step; `/start-recon` when ready.

## Extending the workspace

Add Skills under `.opencode/skills/<id>/SKILL.md`, Commands under
`.opencode/commands/`, Agents under `.opencode/agents/` — or use
`tutrex skills create/import/add`. Anything you add is preserved across
TUTREX updates (see `docs/SKILLS_GUIDE.md`). The shared global Skills
library lives in your per-user TUTREX data directory and seeds from the
core skills on first init.
