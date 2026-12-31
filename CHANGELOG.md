# Changelog

All notable changes to TUTREX are documented here.

## [1.0.0] — 2026-12-31

First production release.

### Product installation

- Release archives with bundled, pinned official Node.js 26.15.1 LTS runtime
  (`runtime-pin.json`); upstream checksum verification at build time,
  signature verification when `gpg` is available (recorded per artifact in
  `release-manifest.json`).
- Per-user installers (`install.cmd` / `install.sh`), no admin rights, no
  PATH/shell-rc changes without consent. Atomic, reversible updates with
  previous-version preservation and rollback.
- Manual developer installation and AI-assisted installation
  (`INSTALL_FOR_AGENT.md`) documented alongside the zero-prerequisite path.
- Node.js SEA spike: GO on Windows x64 for a CommonJS entry (SQLite and
  embedded assets verified), not promoted for v1 — TUTREX is an ESM
  multi-file application and promotion requires per-platform CI proof.

### CLI & workspaces

- `tutrex init` (interactive/flags, idempotent, checksum-tracked manifest,
  backups before updating modified managed files, user files preserved),
  `doctor`, `status`, `checkpoint`, `resume`, `plan`, `journal`, `decisions`,
  `scope`, `tasks`, `sessions`, `tools`, `skills`, `appmap`, `hypotheses`,
  `findings`, `coverage`, `knowledge`, `learning`, `report`, `update`,
  `uninstall`, `eval`.
- OpenCode V2-native generated workspaces: `opencode.jsonc` with ordered
  permission rules and compaction config, 4 agents, 19 commands, 13 skills,
  best-effort journal plugin, `AGENTS.md`, neutral `AGENT_COMPATIBILITY.md`.

### Intelligence & coordination

- Persistent memory over a SQLite coordination store: hash-chained events,
  exported snapshot/journals, crash/corruption recovery, checkpoint backups.
- Methodology planner with deterministic next-best-action computation.
- Multi-session orchestrator: session registry, task ownership, shared/
  exclusive leases, persisted conflicts, stale-session reconciliation,
  handoffs, shared budgets, project stop control.
- Skill evolution: shared library + project installs, validation, fixture
  tests, diff/update/rollback lifecycle.
- Application Map, hypothesis engine, OWASP coverage matrix, evidence-gated
  finding validation, report quality scorecards, five report types.
- Learning Mode (OFF by default): project/session/task scopes, explanations
  strictly from recorded history, honest progress levels.
- Tool registry with approval-gated install/update/remove/verify; TUTREX
  never silently installs, upgrades, or removes anything.

### Platform support at release

- **Advertised:** Windows x64 (locally built archive, clean-runtime smoke
  test with system Node removed from PATH, Method A installer verified).
- **CI-configured, not yet advertised:** Linux x64, Linux ARM64, macOS ARM64
  (advertised only after their first green CI package + smoke run).
- Development runtime: Node ≥ 22.14.0 (tested on 22.14.0; bundled 26.15.1
  verified locally on Windows x64).

### Tests

- 78 automated tests passing (`npm test`): CLI, platform detection (mocked
  Kali/WSL), scope matrix, init/re-init, state recovery, multi-process
  sessions, tools approval lifecycle, skills lifecycle, install/update/
  rollback, agent eval benchmarks.

The pre-existing GitHub Pages placeholder site is preserved at tag
`pages-site-2026-12-31` / branch `archive/pages-site`.
