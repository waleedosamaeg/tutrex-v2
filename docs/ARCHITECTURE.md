# Architecture

## Principles

1. **TUTREX prepares the environment; OpenCode + your model do the reasoning.**
   No model/provider/API key is ever hardcoded.
2. **Enforcement lives in the CLI, not in Markdown.** Skills and Commands
   instruct the Agent; the `tutrex` CLI performs validated, transactional
   state changes and gated operations. Correctness never depends on prompt
   compliance alone.
3. **One source of truth.** `.tutrex/coordination/coordination.db` (SQLite)
   owns sessions, tasks, locks, events, conflicts, approvals, budgets,
   findings, and documents. `project-state.json` is a checksummed export;
   `CURRENT_STATUS.md`/`NEXT_ACTIONS.md` are derived views; JSONL logs are
   exported views. Human-editable YAML (`scope.yaml`,
   `tool-registry.yaml`) is hash-checked and re-imported transactionally.
4. **User work is untouchable.** Manifest-tracked ownership (managed/seed/
   user) with SHA-256 checksums; modified managed files are backed up before
   updates; user Skills/Commands/Agents are never silently overwritten.

## Repository layout

```
src/
  cli.ts                  entrypoint + dispatch + help
  commands/               doctor, init, state (tasks/sessions/scope/journal),
                          intel (findings/hypotheses/appmap/coverage/knowledge/
                          learning/report), tools, skills, system (update/eval)
  state/store.ts          SQLite store: migrations, hash-chained events,
                          sessions/tasks/locks/conflicts/approvals/budgets
  state/project.ts        project open/recovery, scope freshness, exports
  state/render.ts         CURRENT_STATUS / NEXT_ACTIONS rendering
  scope.ts                scope model + strict canonical target parsing + exact/subdomain/IP/CIDR matching
  methodology.ts          deterministic next-best-action engine
  intel.ts                application map, hypotheses, coverage, findings gate,
                          capability vocabulary, finding links + suggestions
  chains.ts               finding-graph analysis: attack chains, keystones,
                          precondition gaps, cycles, root-cause clusters, motifs
  learning.ts             scopes, progress levels, journal-based explanations
  knowledge.ts            provenance/freshness-tracked knowledge sources
  tools/catalog.ts        curated tool definitions (trusted sources only)
  tools/registry.ts       registry loading, detection, verification, plans
  skills/library.ts       global library, validation, fixture tests, lifecycle
  platform.ts             OS/arch/shell/WSL/Kali/package-manager/OpenCode detection
  install.ts              per-user product install/update/rollback/uninstall
  eval.ts                 offline agent-quality benchmarks
  report.ts               technical/executive/remediation/retest/progress reports
  run.ts / atomic.ts / redact.ts / paths.ts / version.ts / yamlio.ts
templates/workspace/      generated workspace (agents, commands, skills, plugin)
scripts/                  package-release, smoke-release, sea-spike, installers
test/                     node:test suite (`npm test`; includes the scope-parser differential suite)
docs/                     this documentation set
```

## State design

- SQLite via built-in `node:sqlite` behind a repository layer (zero native
  dependencies; works on the bundled Node 26 and dev Node 22.14+). WAL mode,
  `busy_timeout`, `synchronous=FULL`, versioned migrations.
- Events are append-only and hash-chained (`prev_hash` → `hash`), so journal
  tampering is detectable (`tutrex eval` and tests verify the chain).
- Snapshot export includes `lastEventSeq`, chain head, and a checksum over
  the snapshot body. Recovery: missing/corrupt DB is rebuilt from the last
  snapshot (sessions/tasks/findings/documents restored); events after the
  snapshot are honestly lost and flagged by a recovery checkpoint event.
- Locks use a composite `(resource_key, session_id)` PK: shared locks can be
  held by many sessions; exclusive locks block others. Expired *execution*
  locks are never blindly stolen — they require explicit reconciliation,
  which marks the owning task `uncertain`.
- Conflict records are created in the same transaction that detects them and
  committed before the error is thrown, so conflicts always persist.

## OpenCode integration (verified against official V2 docs, OpenCode 2.6.7)

- `opencode.jsonc`: `$schema`, `default_agent: tutrex`, `instructions`
  (AGENT_COMPATIBILITY.md), `compaction` (`auto`, `background`,
  `keep.tokens=24000`, `buffer 15%`), ordered `permissions`
  ({action, resource, effect}) with a narrow shell allowlist and
  explicit asks for tool installs/product updates, `policies` hard-denying
  agent `sudo`, and a coordination-DB edit deny.
- File-based agents (description/mode/permissions frontmatter), commands
  (`$ARGUMENTS` templates), and skills (name/description frontmatter, ID from
  path) under `.opencode/`.
- Plugin (`.opencode/plugins/tutrex.ts`): V2 hooks used best-effort —
  session registration on first prompt, a durable CLI checkpoint before
  compaction, and failure journaling. Memory correctness never depends on it.
- Compaction summaries are explicitly **not** the project database; durable
  files are. `/checkpoint`, `/status`, `/resume`, `/next` plus the AGENTS.md
  recovery protocol cover compaction and restarts.

## Key decisions

- **Distribution:** release archives + bundled pinned Node (26.15.1 LTS)
  over Node SEA. SEA spike (`scripts/sea-spike.mjs`): GO on Windows x64 /
  Node 22 for a CommonJS entry (SQLite + embedded assets verified), but
  TUTREX is ESM/multi-file and templates are many external assets, so
  promotion would need CJS bundling + asset embedding + per-platform CI.
  Archive remains primary for v1.
- **Single runtime dependency** (`yaml`); everything else is Node stdlib
  (`node:test`, `node:sqlite`, `node:readline/promises`) to keep installs
  and clean-machine behavior predictable.
- **CLI-first enforcement with honest limits:** agent shell access is
  permission-gated in `opencode.jsonc`, and scoped operations are expected
  to flow through `tutrex` subcommands. Markdown instructions alone are
  never treated as enforcement.
- **Skills are copies, not symlinks** (portable on Windows/macOS without
  developer mode), versioned in the shared library with rollback.

## Execution boundaries (honest limits)

The `tutrex` CLI itself makes **no target-facing network connections**.
Its only network use is product self-update (GitHub release API + archive
download, with timeouts, a hard size bound, and SHA-256 verification) and
local subprocess probes (tool version checks, approved installers).
Recon/provider execution is delegated to the running Agent and external
tools (curl, official CLIs, scanners, the harness browser), which the CLI
does not drive. Consequences, stated plainly:

- `tutrex scope check` is the reusable authorization gate, and the CLI
  enforces it for everything the CLI itself executes — but the CLI cannot
  enforce DNS resolution, redirect-by-redirect validation, or
  DNS-rebinding resistance inside a tool the Agent runs. Those remain the
  Agent/operator's responsibility under the same scope rules; see
  `docs/SECURITY_AND_SCOPE.md`.
- Provider budgets (Shodan/Censys/urlscan) are metered by TUTREX at
  `recon ingest` time from Agent-reported consumption. TUTREX never calls
  providers itself, so it cannot enforce provider-side quotas; the
  planner's estimates and the ingest-time accounting are the control.
- Process execution goes through `src/run.ts`: argv arrays, no shell,
  timeouts, bounded capture. Windows `.cmd`/`.bat` routing refuses
  arguments containing `%`, `"`, or control characters rather than
  building an injectable `cmd.exe` line.
- A capability is only ever reported `ready` after a recorded,
  verification-passing check (external services: env presence + recorded
  opt-in, which is their documented ceiling). Presence of an executable
  alone reads `present-unverified`, never ready.

## Future work (proposals, not implemented features)

- **Local dashboard:** not implemented. The CLI's `--json` surfaces
  (`status`, `resume`, `tools list`, `findings chains`, capabilities
  status) are the intended API foundation. A future dashboard must bind
  to loopback by default, require local authentication for any network
  exposure, and serve only redacted data. Do not treat any mockup as a
  feature.
- **Docker execution:** cancelled by maintainer decision D6
  (`docs/CAPABILITY_LAYER.md` §11.18). The `docker` capability location
  is declared-only detection; there is no Docker adapter. The execution
  contract a future adapter must satisfy is the one `src/run.ts` already
  provides: argv-only execution, timeout, bounded output, and recorded
  metadata (command, exit code, duration, truncation).
- **Community Skills:** user-supplied Skills are local, checksum-tracked
  copies installed only through the approval-gated lifecycle; there is
  no remote marketplace and no automatic code execution from a Skill
  beyond what generated-workspace permissions explicitly allow.

## Testing strategy

`npm test` (node:test, no framework) covers: CLI surface and exit codes;
platform detection with injected environments (mocked Kali/WSL, labeled as
simulated); the full scope-matching matrix; init/re-init preservation with
checksum/backup verification; journal redaction and hash-chain tamper
detection; snapshot/DB recovery; **real multi-process** session tests
(parallel registration/claims, duplicate assignment, conflicts, leases,
reconciliation, budgets, concurrent event appends); tools approval
lifecycle against a fixture binary; skills lifecycle; findings gate;
learning honesty rules; per-user install/upgrade/rollback/uninstall and
archive checksum verification; offline eval benchmarks; and generated
workspace structure. Release archives additionally pass
`scripts/smoke-release.mjs` with system Node removed from PATH.
