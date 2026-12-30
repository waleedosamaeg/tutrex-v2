# TUTREX v1 — Implementation Status (durable checkpoint)

Last updated: 2026-12-31 (development session, autonomous run)
Repository: local only. **Nothing has been pushed; no GitHub Release published.**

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
- [ ] Phase 1 spike — Node SEA go/no-go (non-blocking; archive is primary).
- [x] Phase 2/3 — workspace templates (`templates/workspace/`): 4 agents,
      19 commands, 13 skills (+ fixtures/references), journal plugin,
      AGENTS.md, AGENT_COMPATIBILITY.md, opencode.jsonc (V2 schema),
      scope/project/tool-registry seeds. `tutrex init` verified end-to-end
      in a temp dir with spaces + a path-like name (found & fixed YAML
      escaping and SQL placeholder bugs; conflict records now commit before
      throwing; locks migrated to composite PK for multi-holder shared locks).
- [ ] Phase 4/5/6 — acceptance tests for state/scope/multi-session/tools/skills.
      (in progress)
- [ ] Phase 7/8 — skill evolution acceptance + advanced intelligence acceptance.
- [ ] Packaging — `scripts/package-release.mjs`, installer templates, CI +
      release workflows, local archive build + clean-runtime smoke test.
- [ ] Phase 9 — full documentation set.
- [ ] Final verification + completion report.

## Pending approvals (do not perform without explicit user authorization)

- Publishing a GitHub Release or pushing to the remote.
- Installing software globally, modifying system security policies,
  elevation/sudo, installing optional penetration-testing tools, any external
  target access. (None attempted; none needed for the work above.)

## Test log

- `npm run build` — passes (tsc clean).
- Manual local checks so far: `--version`, `doctor` (text + JSON),
  `opencode check`. Full `node --test` suite is added with the templates phase
  and run at every subsequent gate.

## Next actions

1. Write workspace templates (agents, commands, 13 skills, plugin, seeds).
2. Run `tutrex init` end-to-end in temp dirs; fix failures.
3. Add the automated test suite; run it; fix failures.
4. Packaging scripts + local release-archive smoke test.
5. Documentation set; final verification; completion report in this file.
