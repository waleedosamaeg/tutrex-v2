# TUTREX v1 — Implementation Status (durable checkpoint)

Last updated: 2026-12-31 (development session, autonomous run)
Repository: pushed to `waleedosamaeg/tutrex-v2` (main + archive branch + tags),
**GitHub Release v1.0.0 published** with explicit user approval.

## Approved architecture (summary)

- Distribution: release archives with bundled pinned official Node.js runtime
  (`runtime-pin.json` → Node 26.15.1 LTS “Lithium”, subject to CI verification).
  Node SEA is an optional spike, never blocking.
- Platforms advertised only after real CI build + smoke tests pass
  (Windows x64 / Linux x64 first).
- Per-user installation, no admin, no PATH/shell-rc changes without consent,
  no MSI in v1. Previous version preserved until new one verifies; atomic,
  reversible updates.
- Single source of truth: `.tutrex/coordination/coordination.db` (SQLite).
  `project-state.json` = exported snapshot; `CURRENT_STATUS.md` = derived view;
  JSONL logs = exported views. All state mutations go through the `tutrex` CLI.
- OpenCode V2 native structures only (verified against current official docs
  for the installed OpenCode 2.6.7): `default_agent`, ordered permission rules
  `{action, resource, effect}`, file-based agents/commands/skills, compaction
  config, plugin hooks (prompt/compaction/tool/permission) used best-effort only.
- Minimum development Node: 22.14.0 (tested locally on this machine).

## Phase checklist

- [x] Phase 0 — decisions approved; original Pages site preserved at tag
      `pages-site-2026-12-31` and branch `archive/pages-site`.
- [x] Phase 1 (core) — TypeScript CLI skeleton, `--help/--version`, platform
      detection (OS/arch/shell/WSL/Kali/package managers/OpenCode/PowerShell
      policy), `doctor`, safe argv process execution, atomic writes,
      redaction, scope engine, SQLite store (hash-chained events), methodology
      next-action engine, intel/learning/knowledge modules, tool registry +
      catalog, Skills library, install/update module, eval module.
      Verified locally: build clean; `doctor` correctly reports Restricted
      PowerShell policy and OpenCode 2.6.7; no SQLite warning leakage.
- [x] Phase 1 spike — Node SEA: **GO on Windows x64 / Node 22.14** for a
      CommonJS entry (node:sqlite + embedded assets verified via
      `scripts/sea-spike.mjs`, result in `dist-release/sea-spike-result.json`).
      Not promoted: TUTREX is ESM/multi-file; promotion needs CJS bundling,
      asset embedding, and per-platform CI proof. Archive remains primary.
- [x] Phase 2/3 — workspace templates (`templates/workspace/`): 4 agents,
      19 commands, 13 skills (+ fixtures/references), journal plugin,
      AGENTS.md, AGENT_COMPATIBILITY.md, opencode.jsonc (V2 schema),
      scope/project/tool-registry seeds. `tutrex init` verified end-to-end
      in a temp dir with spaces + a path-like name (found & fixed YAML
      escaping and SQL placeholder bugs; conflict records now commit before
      throwing; locks migrated to composite PK for multi-holder shared locks).
- [x] Phase 4/5/6 — acceptance tests: **78/78 passing** (`npm test`), covering
      CLI, platform (mocked Kali/WSL + real Windows), scope matching matrix,
      init/re-init preservation, state/journal redaction + hash-chain tamper
      detection, snapshot/DB recovery, multi-process sessions (parallel
      registration/claims, duplicate assignment, exclusive conflicts persisted,
      shared locks, expired-execution-lock reconciliation, stale sweep,
      handoff, budgets, stop), tools approval lifecycle with a fixture binary,
      skills lifecycle (create/import/validate/test/update/rollback/conflicts),
      findings gate + reports, learning scopes/progress honesty, per-user
      install/upgrade/rollback/uninstall, archive SHA-256 update, eval benchmarks,
      and generated-workspace validation. Bugs found & fixed along the way:
      YAML escaping on path-like names, SQL placeholder count, conflict-record
      transaction rollback, locks composite PK (shared multi-holder) + migration,
      Windows `Path`/`PATH` casing in executable lookup, empty-DB recovery trap.
- [x] Phase 7/8 — skill evolution + advanced intelligence acceptance (in the
      78-test suite: skills lifecycle, findings gate, hypothesis scoring,
      coverage rules, Application Map verified-vs-inferred, reports/redaction,
      learning honesty).
- [x] Packaging — `scripts/package-release.mjs` (member-only Node extraction
      so Linux archives cross-build from Windows), `install.cmd` (goto-based,
      CRLF-normalized) / `install.sh`, CI + release workflows, local builds:
      - `tutrex-1.0.0-windows-x64.zip` — bundled Node 26.15.1 SHA-256 **and**
        GPG signature verified; clean-runtime smoke PASS (system Node removed
        from PATH); Method A `install.cmd` verified end-to-end.
      - `tutrex-1.0.0-linux-x64.tar.gz` — cross-built locally with verified
        Linux Node binary; **not advertised** until Linux CI smoke passes
        (WSL is not installed on this machine; installing it was not authorized).
- [x] Phase 9 — full documentation set (15 docs + INSTALL_FOR_AGENT.md +
      README/README.ar.md/CHANGELOG/SECURITY).
- [x] Final verification — `npm test` 78/78; OpenCode `debug agents` in a
      generated workspace lists all 4 TUTREX agents; archives + SHA256SUMS +
      release-manifest in `dist-release/` (git-ignored build output).

## Known limitations (honest)

- Linux/macOS/ARM64 **were advertised 2026-12-31** after CI run
  52974095830 went fully green (6/6 test jobs + 4/4 package jobs incl.
  clean-runtime smoke). Windows ARM64 and macOS x64 remain unsupported
  (no CI runners wired). Two CI-only bugs were found and fixed in the
  process: templates' `.tutrex/` seeds were git-ignored (anchored the
  ignore to repo root), and Windows CI needed System32 tar preference +
  LF line endings.
- Legacy `nodejs.org/dist/KEYS` now 404s; packaging falls back to the
  signer key from keys.openpgp.org by signature keyid (recorded in manifests).
- Snapshot recovery restores sessions/tasks/findings/documents; journal
  events after the last snapshot export are lost in that path (flagged by
  the recovery event + sequence gap).
- OpenCode commands/skills follow the official V2 file formats and are
  structurally validated; agents were verified live via `opencode debug
  agents`. Live in-session command execution was not exercised (would
  consume a model call); the plugin is best-effort by design.
- WSL/Kali detection is unit-tested with injected environments (simulated),
  not yet on real WSL/Kali machines.

## Pending approvals (do not perform without explicit user authorization)

- Publishing a GitHub Release or pushing to the remote.
- Installing software globally, modifying system security policies,
  elevation/sudo, installing optional penetration-testing tools, any external
  target access. (None attempted; none needed for the work above.)

## Test log (final)

- `npm test` — **78 passed, 0 failed** (node:test; build via pretest).
- `node scripts/smoke-release.mjs --archive dist-release/tutrex-1.0.0-windows-x64.zip`
  — SMOKE PASS on bundled Node 26.15.1 with system Node removed from PATH.
- Method A: extracted archive + `install.cmd` (answers y/n) installed
  per-user and verified with the installed launcher.
- OpenCode 2.6.7 `debug agents` in a generated workspace lists `tutrex`,
  `methodology-planner`, `learning-tutor`, `quality-reviewer`.
- SEA spike: GO (win-x64, Node 22.14, CJS entry) — not promoted.

## Next actions for the maintainer

1. ~~Push + run CI~~ — DONE 2026-12-31 (run 52974095830 fully green;
   Linux/macOS now advertised in `docs/PLATFORM_SUPPORT.md`).
2. ~~Tag `v1.0.0`~~ — DONE 2026-12-31 with explicit user approval:
   https://github.com/waleedosamaeg/tutrex-v2/releases/tag/v1.0.0
   (4 platform archives + SHA256SUMS + release-manifest.json; Windows
   asset hash spot-verified against the published SHA256SUMS after release.
   Note: an unrelated docs-only CI run on main failed only on macOS runner
   capacity ("job was not acquired") — infrastructure flake, all other
   jobs green; the Release run itself included a successful macOS build.)
3. Real-machine WSL/Kali checks when available.
