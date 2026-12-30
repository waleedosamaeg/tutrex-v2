# {{PROJECT_NAME}}

A **TUTREX** workspace (TUTREX {{TUTREX_VERSION}}) — an AI-powered pentesting
and learning environment built for OpenCode. The Agent works from persistent
project state (not conversation memory), follows an explicit methodology,
enforces authorized scope, coordinates multiple sessions safely, and can
teach you what it did whenever you ask.

## Quick start

```bash
cd {{PROJECT_SLUG}}
opencode
```

Then try `/status`, `/next`, or `/resume`. Before any active testing, set
authorization and authorized assets in `.tutrex/scope.yaml` and run
`tutrex scope validate`.

## Structure

- `AGENTS.md` — primary Agent instructions and recovery protocol
- `AGENT_COMPATIBILITY.md` — how any AI harness should read this workspace
- `opencode.jsonc` — OpenCode configuration (no model/provider hardcoded)
- `.opencode/agents|commands|skills|plugins/` — TUTREX Skills, Commands, Agents
- `.tutrex/` — canonical state (SQLite), scope, journals, plans, findings,
  evidence, reports, checkpoints (mutate via the `tutrex` CLI only)
- `custom/` — your own extensions; TUTREX never overwrites user files

## Useful commands

```bash
tutrex status          # verified current state
tutrex plan next       # recommended next action
tutrex checkpoint      # durable checkpoint
tutrex resume          # context-recovery bundle
tutrex scope check example.com
tutrex tools list
tutrex skills list
```

Learning Mode is **OFF by default** in this workspace
(`learningModeDefault: {{LEARNING_MODE}}`). Enable it per project, session,
or task with `/learning-on` or `tutrex learning set …`.

See the TUTREX repository documentation (`docs/WORKSPACE_GUIDE.md`,
`docs/MEMORY_AND_RECOVERY.md`, `docs/SECURITY_AND_SCOPE.md`) for the full
model. Only test systems you own or have explicit permission to test.
