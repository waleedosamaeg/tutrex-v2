# Agent Workflows

TUTREX's primary Agent (`tutrex`, OpenCode primary agent set as
`default_agent`) is a strategic testing partner. It inherits your model;
subagents inherit it too unless explicitly configured otherwise.

## Roles

| Agent | Mode | Job |
| --- | --- | --- |
| `tutrex` | primary | Owns context, scope, methodology, execution, records, and the final recommendation. Integrates all subagent output into canonical state. |
| `methodology-planner` | subagent | Read-only planning depth: phases, dependencies, prerequisites, next step. Denied edits and non-tutrex shell. |
| `learning-tutor` | subagent | Journal-grounded teaching when Learning Mode applies. Read-only. |
| `quality-reviewer` | subagent | Evidence/report quality second opinion before promotions. Read-only. |

Subagents advise; the primary Agent records. There are deliberately few
agents — no superficial duplicates.

## Strategic behavior (not blind obedience)

For significant requests the Agent provides: interpretation → current-state
assessment → preferred recommendation → rationale → assumptions →
alternatives → risks/limits → approvals needed. It challenges premature
methodology (e.g. "start active recon" before passive organization and
scope are complete) with specifics from recorded state, while making
low-risk decisions autonomously inside granted permissions. Mandatory
prerequisites, recommendations, and options are always distinguished;
no user preference overrides authorization, scope, or safety.

## Standard lifecycle

```
Request → load context (resume/status) → validate scope/permissions →
understand methodology → plan task + claim it → check tools
(approve installs) → execute approved work → analyze → validate findings →
journal + update state → strategic self-review (significant tasks) →
recommend next action → optional Learning Mode explanation
```

See the methodology-planner skill's `references/task-lifecycle.md` in any
generated workspace.

## Agent evaluation

`tutrex eval run` executes repeatable offline benchmarks over the
deterministic intelligence (scope decisions, next-action rules, finding
gate, hypothesis prioritization, learning defaults, event-chain integrity,
template skill validity) and `npm test` carries the CLI-level fixtures.
Skill/agent changes should keep these green; a newer Skill is never
activated on novelty alone — the test gate decides.

## Permissions model (generated opencode.jsonc)

- Default: ask. Read-only local inspection and `tutrex *` are allowed;
  `.env` reads and coordination-DB edits are denied; raw evidence reads ask.
- Tool installs, product updates, self-install, and uninstall via the
  `tutrex` CLI require approval (`ask` rules after the broad allow).
- Agent shell `sudo` is hard-denied by policy; elevated installs go through
  TUTREX's own approval flow which prints exact commands.
- Boundary honesty: OpenCode's shell scanner is best-effort, so the design
  keeps a narrow allowlist and routes state/scope mutations through the CLI
  rather than trusting prompt text.
