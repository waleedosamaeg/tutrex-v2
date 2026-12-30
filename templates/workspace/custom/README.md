# User-owned extension area

Files you place here are **yours**. TUTREX updates never overwrite or delete
user-created files, custom Skills, custom Commands, or custom Agents.

- Personal Skills belong in `.opencode/skills/<skill-id>/SKILL.md` (or the
  shared library via `tutrex skills create/import`).
- Personal Commands belong in `.opencode/commands/`.
- Personal Agents belong in `.opencode/agents/`.

TUTREX-managed files are tracked with checksums in `.tutrex/manifest.json`;
modified managed files are backed up before any safe update.
