<p align="center">
  <img src="assets/logo-readme.png" alt="TUTREX — Pentesting & Learning Workspace" width="720">
</p>

# TUTREX

**AI-Powered Pentesting & Learning Workspace** — a cross-platform CLI that
prepares structured, persistent, intelligent OpenCode workspaces for
authorized Web Application Security Testing.

TUTREX is **not** the AI agent. OpenCode and your chosen model do the
reasoning; TUTREX prepares and manages the environment they work in:
project initialization, OpenCode-native Skills/Commands/Agents, persistent
project memory that survives context compaction, methodology planning,
multi-session coordination, approval-gated tool management, skill evolution,
and optional on-demand Learning Mode.

> Use TUTREX only on systems you own or have explicit permission to test.

## Quick start (ready-to-use release — no Node.js required)

1. Download the archive for your platform from GitHub Releases (see
   `docs/PLATFORM_SUPPORT.md`) and verify it against `SHA256SUMS`.
2. Extract it fully, then run `install.cmd` (Windows) or `./install.sh`
   (Linux/macOS). Installation is per-user; PATH changes are opt-in.
3. Verify and go:

```bash
tutrex --version
tutrex doctor
tutrex init my-first-project
cd my-first-project
opencode
```

With Learning Mode from the start: `tutrex init my-first-project --learning`.
Learning Mode is **OFF by default**.

## Manual developer installation

Requires Node.js ≥ 22.14.0 and npm (Git optional):

```bash
git clone <this repository> tutrex && cd tutrex
npm install
npm run build
npm test
npm link        # puts `tutrex` on PATH, or run: node dist/cli.js
```

See `docs/INSTALLATION.md` for all three installation methods (release,
manual, AI-assisted via `INSTALL_FOR_AGENT.md`).

## What you get in a workspace

- `tutrex init` creates an OpenCode-native project: `opencode.jsonc`
  (V2 schema, no model/provider hardcoded), `.opencode/agents|commands|skills`,
  18 curated Skills (including Bug Hunting Playbooks, Output Intelligence and Finding Correlation), 22 Commands, a strategic primary Agent plus
  methodology-planner / learning-tutor / quality-reviewer subagents.
- Persistent memory: SQLite coordination store (sessions, tasks, locks,
  hash-chained event journal), exported `project-state.json` snapshot,
  derived `CURRENT_STATUS.md`, checkpoints, and a context-recovery protocol.
- Methodology planning with completion criteria and a deterministic
  next-best-action engine (`tutrex plan next`, `/next`).
- Real scope enforcement: exact/subdomain/IP/CIDR matching (excludes win)
  over strict canonical target parsing (noncanonical numeric IP forms such
  as `0177.0.0.1` or `2130706433` are rejected, never reinterpreted),
  authorization required before active testing, shared request budgets.
- Multi-session coordination: safe parallel sessions, conflict detection,
  leases with reconciliation, handoffs — tested with real parallel processes.
- Skill evolution: shared global Skills library, per-project registries,
  validate/test/diff/update/rollback. Your own Skills (any domain, not just
  security) are never silently overwritten.
- Application intelligence: Application Map, hypothesis engine, OWASP-based
  coverage matrix, evidence-gated finding validation, report quality
  scorecards, and professional reports.
- Finding Graph & attack chains: findings carry capabilities
  (preconditions/grants), deterministic link suggestions at creation,
  derived attack chains with keystones and reachability, a context pack
  per asset/task, and ruled-out dead ends — so the agent knows when an
  earlier low finding is the key to a later one, across sessions.
- Learning Mode (optional): explains *actual recorded* operations from the
  journal when enabled, tracks progress honestly
  (explained → observed → practiced → independent).

## CLI at a glance

```bash
tutrex init [name] [--learning]     # create/update a workspace
tutrex doctor                       # environment diagnosis
tutrex status | resume | checkpoint # memory surfaces
tutrex plan next                    # recommended next action
tutrex scope check <target>         # authorization check (exit 3 = denied)
tutrex tools list|check|install     # approval-gated tool management
tutrex skills list|validate|test    # skill ecosystem
tutrex sessions list|locks|tasks    # multi-session coordination
tutrex findings validate <id>       # evidence gate
tutrex report generate --type technical
tutrex output config|templates|validate|learn  # Output Intelligence Engine
tutrex --update                      # self-update to the latest release (verified, reversible)
tutrex update check|apply           # atomic, reversible product updates
```

Full reference: `docs/CLI_REFERENCE.md`. Architecture: `docs/ARCHITECTURE.md`.

## Documentation

- Installation & platforms: `docs/INSTALLATION.md`, `docs/PLATFORM_SUPPORT.md`, `docs/DEPENDENCY_MANAGEMENT.md`
- Workspace & skills: `docs/WORKSPACE_GUIDE.md`, `docs/SKILLS_GUIDE.md`
- Agent behavior: `docs/AGENT_WORKFLOWS.md`, `docs/METHODOLOGY.md`
- Memory: `docs/MEMORY_AND_RECOVERY.md`
- Learning: `docs/LEARNING_MODE.md`
- Tools & scope safety: `docs/TOOLS_AND_DEPENDENCIES.md`, `docs/SECURITY_AND_SCOPE.md`
- Contributing: `docs/CONTRIBUTING.md` · Security: `SECURITY.md` · Arabic intro: `README.ar.md`

## Status

Current version: **1.4.0** (`package.json`; see `CHANGELOG.md` for the
release history). Each advertised platform's release archive is built and
clean-room smoke tested in CI and advertised only after passing (evidence
in `docs/PLATFORM_SUPPORT.md`). No automatic scans, no silent installs,
no hardcoded models, no cloud anything — the CLI and workspaces are local.

The original GitHub Pages placeholder site for this repository is preserved
at tag `pages-site-2026-12-31` / branch `archive/pages-site`.

## License

MIT — see `LICENSE`.
