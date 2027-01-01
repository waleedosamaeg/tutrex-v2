# Changelog

All notable changes to TUTREX are documented here.

## [Unreleased]

## [1.4.1] — 2027-01-01

### Security hardening (scope parser, execution, budgets, approvals, redaction)

- **Strict canonical scope parsing** (`src/scope.ts`): IPv4 acceptance no
  longer relies on a tautological check — canonical dotted-decimal only,
  cross-checked with `node:net`. Noncanonical numeric forms (octal/hex/
  integer/short IPv4, in bare *and* URL form) are rejected instead of being
  reinterpreted differently by different parsers; bracketed IPv6 URLs and
  dotted IPv4-mapped IPv6 now parse correctly; IPv4-mapped addresses match
  their IPv4 form for exact/CIDR rules; CIDR prefixes reject `24.0`/`+24`/
  `0x18`/`024`; IDNA hosts normalize to punycode in bare and URL form;
  explicit rule `type:` must agree with the classified kind. New
  `test/scope-parser.test.mjs` regression suite.
- **Execution safety** (`src/run.ts`, WSL probes, self-update download):
  async capture is output-bounded with a `truncated` flag; timeouts
  escalate to SIGKILL; Windows `.cmd`/`.bat` routing refuses `%`, `"`, and
  control characters in arguments; WSL probe tokens can no longer smuggle
  shell metacharacters; release downloads are streamed under a hard size
  bound with a timeout; the Unix installer escapes the shell-rc PATH line.
- **Budgets & approvals** (`src/state/store.ts`, migration v4): budget
  consumption is one conditional atomic UPDATE (positive-integer amounts
  only — no negative "refunds"); re-ingesting identical metered provider
  output does not double-charge; approvals may bind to a scope hash, are
  session-scoped fail-closed, and scope-bound approvals are revoked
  (audit-preserved) when `scope.yaml` changes.
- **Redaction** (`src/redact.ts`): JSON credential fields, URL userinfo
  passwords, presigned-URL signatures, and `sk-`/`xoxb-`/`glpat-`/`AIza`
  token formats are redacted; structured values under secret-named keys
  are redacted whole.
- **Capability readiness**: a present-but-unverified executable/dataset is
  planned as `unverified`, never `ready` (external services keep their
  documented env-presence ceiling, gated by opt-in + budget).
- Docs synchronized: README/PLATFORM_SUPPORT/INSTALLATION version
  references, ARCHITECTURE test count and execution-boundary limits,
  CAPABILITY_LAYER status (Phases A–C shipped in 1.4.0), and
  SECURITY_AND_SCOPE strict-parsing/network-boundary sections.

### Completion semantics (workspace templates)

- Generated workspaces now codify the maintainer rule: a task/session
  is only finished when its commits are pushed to the main remote
  branch and verified there (clean tree, no local-only commits).
  Local-only, side-branch, open-PR, release-only, or checkpoint-only
  work must be reported as outstanding. (`TEMPLATE_VERSION` 1.2.1.)

## [1.4.0] — 2027-01-01

### Merged from PR #1 (Capability Layer + contextual help + playbooks)

- Capability Layer Phases A–C, contextual `tutrex help` / `/help`,
  the `bug-hunting-playbooks` skill (incl. origin-IP/CDN-edge discovery),
  and recon-assistant/scope/template upgrades merged from
  `feat/capability-layer-phase-a` and released here. See the
  Capability Layer and Study Journey sections below (both ship in 1.4.0).

### Capability Layer — Phase A (`docs/CAPABILITY_LAYER.md`)

- The tool catalog becomes a **capability registry**: every entry now has a
  `kind` (`executable` | `dataset` | `external-service` |
  `harness-capability`), `phases`, passive/active `mode`, `auth`
  (env-var *name* only — values are never persisted), and an egress level
  (`none` | `query-metadata` | `submit-content`). Detection covers PATH
  executables, **datasets by sentinel files**, and **services by env-name
  presence**; status gains **health** (`verified` / `present-unverified` /
  `degraded` / `missing` — presence alone never reads as verified for
  services) and **location-keyed records** (`local|wsl|kali|docker`;
  WSL/Kali probes are detection-only in this phase). `tools list/check/
  verify` accept `--kind`/`--location`; `doctor` gains a capability summary.
- New built-ins: `httpx`, `dnsx`, `katana`, `ffuf` (with parser ids),
  **SecLists as a shared per-user dataset** (system location first, else an
  approval-gated shallow clone into `<userDataRoot>/resources/seclists` —
  size/source/exact argv shown, declines install nothing), no-key services
  `crtsh` + `wayback-cdx`, opt-in services `urlscan`/`shodan`/`censys`
  (search/profile defaults are query-metadata only; submit-content is
  barred from default plans), and self-reported harness capabilities
  (in-app browser, real-Chrome profile, web access) that the CLI records
  unknown until the running Agent reports them.
- **`tutrex recon ingest`** deterministically parses raw tool output
  (subfinder, httpx JSONL, dnsx, katana, ffuf JSON, nmap XML, crt.sh,
  Wayback CDX, Shodan/Censys/urlscan JSON), dedupes against prior
  observations and scope, classifies candidates
  (`candidate-new`/`already-known`/`wildcard-artefact`, confidence hints
  only — passive data never verifies), stores a redacted evidence copy,
  and records the run in a **question-keyed run registry** (`recon runs` /
  `recon observations`) whose per-question TTL skips fresh repeats unless
  `--force`. Unknown formats are stored `unparsed` and assert nothing.
- Skills/templates teach the model: recon source matrix by question,
  egress levels, browser modes (isolated preferred), capability inventory
  at session start, and ingest-first workflows. Phase B (planner, quota
  accounting, browser-capture ingest) and WSL/Docker execution remain
  deferred per the design doc. 11 new tests; full suite 132/132.
- **Phase B:** `tutrex capabilities plan` — deterministic, explainable
  planning (`recon-passive|recon-full|recon-active` profiles, per-item
  why/question/egress/estimate, fallback substitution, fresh-run skips,
  `--exclude`/`--only`, side-effect-free `--dry-run`, and `--apply`
  batch installs through the shared install core after one confirmation);
  recorded per-service `capabilities optin|optout` (latest decision wins)
  with metering budgets (`service:<id>:queries`) that block over-budget
  items; browser HAR/JSONL and JS-bundle ingest parsers; cross-source
  corroboration confidence upgrades and `shared-infrastructure`
  classification for passive-index IPs; **atomic shared-dataset updates**
  (clone→verify→swap under an exclusive lock, old copy removed only after
  verification); and a `plan next` rule recommending the planner in recon
  phase before any runs are recorded. 5 more tests (16 capability tests
  total).
- **Phase C:** provider execution workflow under recorded opt-ins —
  `tutrex capabilities status` (live env presence by name, latest opt-in
  decision, metering-budget remaining per service); official-CLI/curl
  guidance baked into the Shodan/Censys/urlscan catalog entries (TUTREX
  itself never calls providers, so keys never enter CLI logs);
  `recon ingest --units <n> --via <how>` records metered consumption
  against `service:<source>:queries` with opt-in gating and
  block-before-persist on unset/exhausted budgets, plus query provenance
  in run records. 3 more tests (19 capability tests total).

### Study Journey (`/study`)

- New `tutrex study generate` renders a **self-contained educational HTML
  file** from recorded project state only (journal, tasks, decisions,
  hypotheses, findings + evidence-gate scorecards, coverage, AppMap, learning
  progress): step-by-step timeline, computed SVG diagrams (coverage,
  hypotheses, severity, phases), attack-chain flows, per-finding lessons, a
  first-class clean-hunt section when nothing was confirmed, record-quality
  score, and a self-graded quiz. Everything is secret-redacted and
  HTML-escaped; no external assets (works offline). Language defaults to the
  project output config (shipped default `ar-en-terms`, RTL-aware);
  `--lang en|ar|mixed`, `--level`, `--task`, `--out`,
  `--sanitize-for-sharing`, and `--json` are supported, with a `.manifest.json`
  sidecar (source event seq, counts, HTML SHA-256).
- The Agent authors the teaching layer: new bundled skill **`study-companion`**
  + **`/study`** command read all recorded state, write a validated narrative
  JSON (concepts with honest `recorded`/`background`/`example`/`recommendation`
  labels, lessons, lab plan, many quiz questions with answer keys), and let the
  deterministic renderer publish it — narrative can never change computed
  counts or promote suspected findings. Deterministic questions are appended
  automatically (unless `--no-quiz`), so the file still teaches without an
  Agent narrative. Delivery records at most `explained` learning progress
  (unless `--no-record`); see `docs/STUDY.md`.
- **Adaptive Phase B:** `tutrex study context` returns one bounded pack for the
  Agent (timeline, gate verdicts, chains, coverage gaps, AppMap, knowledge/
  glossary refs, prioritized **learning queue**, quiz blueprint). The HTML now
  renders AppMap summary (sensitive entries flagged, unresolved questions),
  references, the learning queue, an optional `--compare <manifest>` growth
  section, and gap-driven deterministic questions (exact missing gate items;
  recorded validation plans). The quiz gained a **missed-questions export**
  (paste back to the Agent to personalize the next study), the narrative
  schema gained `misconceptions`, and `tutrex study flashcards` exports the
  merged quiz + concept cards as Anki TSV for spaced repetition.
- **Teach-back / oral exam (Phase C):** `tutrex study teachback start|grade`
  generates an adaptive exam session from recorded state (keystone findings,
  gate gaps, hypotheses, coverage gaps, decisions, narrative concepts, and a
  counterexample prompt when a confirmed finding exists), each prompt carrying
  `mustCover` rubric anchors, a `misconceptionTrap`, and `followUps`. New
  bundled skill **`teach-back`** + **`/teach-back`** command run it
  conversationally (one prompt at a time, anchors never revealed early,
  counterexamples for solid answers, scaffolding after repeated misses);
  grading validates ids/scores (0..3), refuses re-grading, and records honest
  progress — `practiced`/`independent` only with a `demonstratedSummary`.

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
