# Contributing

## Development setup

Prerequisites: Node.js ≥ 22.14.0 (tested), npm. Git optional.

```bash
npm install
npm run build
npm test
```

On Windows with Restricted PowerShell policy, use `npm.cmd` (the `.ps1`
shims will be blocked — this is expected; do not change your global policy
for TUTREX development).

## Ground rules

- **Extend, don't fork the truth.** One canonical store (SQLite); snapshots
  and Markdown views are exports. New state goes through `src/state/store.ts`
  transactions and the CLI — no direct file edits in command handlers.
- **User work is sacred.** Generated-workspace changes must respect the
  manifest ownership model (managed/seed/user), checksums, and backups.
- **No silent anything.** Installs, updates, removals, PATH changes, and
  external effects need explicit approval paths in the CLI.
- **Tests travel with features.** `npm test` must stay green; multi-process
  behavior needs multi-process tests (see `test/sessions.test.mjs`).
  Platform claims need real evidence — label simulations as simulations
  (`docs/PLATFORM_SUPPORT.md`).
- **Docs are part of the change.** Update `docs/CLI_REFERENCE.md` for CLI
  changes, `docs/ARCHITECTURE.md` for design changes, and this repo's
  `CHANGELOG.md` for user-visible changes. Never document unimplemented
  behavior.
- **Generated workspaces** live in `templates/workspace/`. Keep skills
  lean and fixture-tested; keep `opencode.jsonc` on the current V2 schema
  (verify against https://opencode.ai/docs/ before changing fields).

## Project layout

See `docs/ARCHITECTURE.md`. Runtime dependencies are intentionally minimal
(only `yaml`); proposals to add dependencies need a strong justification.

## Release process (maintainers)

1. `npm test` green locally.
2. CI green on all matrix platforms (`.github/workflows/ci.yml`).
3. Build archives per target: `node scripts/package-release.mjs --target windows-x64`
   (etc.; downloads pinned Node, verifies upstream SHA-256, records
   signature outcome in `release-manifest.json`).
4. Smoke each archive: `node scripts/smoke-release.mjs --archive <archive>`.
5. Update `docs/PLATFORM_SUPPORT.md` only for platforms that just passed.
6. Tag `vX.Y.Z` and dispatch/push the Release workflow
   (`.github/workflows/release.yml`) — publishing requires explicit
   maintainer approval; never publish from a development session by default.

## Reporting issues

Include: `tutrex doctor` output (redact paths/usernames if needed), exact
commands, observed vs expected behavior, and whether the failure reproduces
with a fresh `TUTREX_HOME` (isolated global library/install). Never attach
raw evidence, journals containing secrets, or `.env` files — the CLI
redacts journals, but raw evidence directories are yours to sanitize.
