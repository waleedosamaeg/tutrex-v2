# Changelog

All notable changes to TUTREX are documented here.

## [1.2.0] — 2026-12-31

### Finding Graph & Attack-Chain Intelligence

- Findings can now be **linked** into a persistent graph (SQLite migration
  v3 `finding_links`, snapshot restore included): `enables`,
  `same-root-cause`, `duplicate-of`, `amplifies-impact`, `mitigates`,
  `related-to` edges with suggested/confirmed/rejected status, confidence,
  rationale, and evidence refs. Confirming a link requires a rationale.
- Findings gained optional enrichment: `kind`, `tags`, `cwe`, `owasp`,
  `endpoint`, `parameter`, `observedAsRole`, and canonical capability
  fields `preconditions`/`grants` (English + Arabic aliases normalize to one
  vocabulary). Creating a finding prints **deterministic link suggestions**
  (precondition↔grant match, identical root cause, duplicate title+asset,
  same CWE+asset, shared hypothesis/tag/component, same endpoint), stored
  as `suggested` — the tool proposes, the agent/human decides.
- New CLI: `findings link|links|suggest|related|chains|chain|context`.
  `chains` derives attack chains (confirmed only when every node passes the
  evidence gate and every hop is confirmed — otherwise candidate, never
  laundered), keystones, precondition gaps, enables cycles, root-cause
  clusters, known motifs, reachability from a declared starting state, and
  a transparent combined-severity candidate. Chains can be pinned as
  durable assessments; `context` returns a bounded per-asset/task pack
  (findings, links, chains, open hypotheses, ruled-out dead ends).
- Agent awareness surfaces: `resume` and `CURRENT_STATUS` show graph
  intelligence (pending suggestions, chains, keystone, ruled-out);
  `plan next` prioritizes validating a suspected keystone and reviewing
  pending suggestions; `findings show/update` print related graph state;
  reports gain attack-chain sections (technical/executive/remediation/
  retest/progress) with keystone-first remediation ordering.
- New bundled skill **`finding-correlation`** (+ `/chains`, `/context`
  commands; triage/reviewer/planner/report-writer/primary-agent guidance
  updated): decide suggestions with rationale, challenge candidate chains,
  validate keystones first, record dead ends.
- AppMap linkage (Phase C): map entries accept stable `--id`, `--component`,
  and `--sensitivity critical|high|normal`; findings accept `--component-id`.
  Chains touching sensitive components/data are marked ★, sorted and scored
  first in `findings chains`, `plan next` keystone choice, `resume`/
  `CURRENT_STATUS`, and reports — crown-jewel paths outrank equal-confidence
  noise. A same-component-id suggestion rule joins findings on one component.
- Visualization export (Phase D): `tutrex findings chains --format dot|mermaid
  [--out <path>]` renders the live graph (Graphviz DOT file or Mermaid
  flowchart; suggested links dashed, sensitive nodes highlighted), and
  reports embed the Mermaid diagram for the top chains automatically.

### Startup update notice

- Installed clients now check silently for a newer release when a
  normal command starts (including `tutrex init` workflow starts), at
  most once every 24 hours, with a short timeout and completely
  silent offline behaviour (failures are negatively cached so offline
  runs are not slowed or spammed). When a newer release is known, one
  line is printed to **stderr** (`Update available: TUTREX vX.Y.Z …
  Run 'tutrex --update'`) so stdout/JSON output is never polluted.
  The check is skipped for update/version/doctor/uninstall commands,
  runs for per-user installations (or once a cache exists), and can be
  disabled with `TUTREX_NO_UPDATE_CHECK=1` or `--no-update-check`.
  `tutrex doctor` reports the cached check state, and explicit
  `tutrex --update` refreshes the cache.

## [1.1.0] — 2026-12-31

### Self-update (`tutrex --update`)

- `tutrex --update` (alias `-u`, also bare `tutrex update`) updates a
  per-user installation to the latest GitHub release for the current
  platform: shows current/latest details and release notes, asks for
  approval (skip with `--approve`), downloads the platform archive +
  `SHA256SUMS`, verifies SHA-256, smoke-tests the bundled runtime,
  installs atomically, and preserves the previous version for
  `tutrex update --rollback`. `--check`/`--check-only` only reports.
  The repository defaults to package.json `repository`
  (`--repo`/`TUTREX_REPO` override). Unverified or checksum-mismatched
  downloads are refused and leave the installation untouched.
  Note: clients on v1.0.0 predate `--update`; they upgrade once via a
  fresh release install, then self-update from v1.1.0 onward.

### Output Intelligence Engine (template 1.1.0)

- New bundled skill `output-intelligence` (14th core skill) installed by
  `tutrex init` via the existing manifest/checksum mechanism, seeded into
  the shared Skills library, included in the npm package (`templates/`)
  and release archives. Existing projects receive it safely on re-init;
  foreign same-id skills are reported as conflicts, never overwritten.
- New deterministic CLI: `tutrex output config|templates|validate|learn|knowledge|glossary`
  — preferences/presets, six adaptive report templates, evidence labels,
  record-grounded learning modes, opt-in personal knowledge + glossary
  (evidence-gated statuses), and report quality/Bidi gates (accuracy and
  depth honestly reported as unavailable to automation).
- New `/output` OpenCode command; template `AGENTS.md`/primary agent now
  reference the skill. Docs: `docs/OUTPUT_INTELLIGENCE.md` (main,
  architecture, developer guide) and `docs/OUTPUT_INTELLIGENCE_AR.md`
  (Arabic user guide).
- Fixed `skills list/search --global` library seeding path so bundled
  skills (including the new one) are discoverable in existing libraries.
- No new dependencies; Markdown remains the guaranteed export format
  (HTML/PDF documented as guidance-only, not implemented).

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
