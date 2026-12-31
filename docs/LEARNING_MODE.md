# Learning Mode

Learning Mode is **optional, OFF by default**, and never interferes with
normal task-oriented work. It changes explanations only — never permissions,
scope, or methodology.

## Scopes and priority

| Scope | Set with | Effect |
| --- | --- | --- |
| Project | `tutrex learning set --scope project --on\|--off` | Workspace default (init `--learning` sets this) |
| Session | `--scope session <session-id>` | Overrides project for that session |
| Task | `--scope task <task-id>` | Overrides session and project for that task |

Priority: **task > session > project**. Verify anytime:
`tutrex learning show [--session <id>] [--task <id>]`.
In OpenCode: `/learning-on` / `/learning-off` (ask when scope is ambiguous).

## What it explains (from records, not memory)

`tutrex learning explain-last` / `/explain-last` / `/teach` builds the
explanation from the journal and task records: what was actually done and
in what recorded sequence, which tools/artifacts are referenced, and the
task's completion criteria. The tutor then covers methodology fit, tool
choice and alternatives, meaning of results, uncertainties, vocabulary,
and independent practice. Anything not in the records is labeled general
background or unknown — commands and results are never fabricated.

## Progress levels (honest by design)

| Level | Meaning | Requires |
| --- | --- | --- |
| `explained` | Agent explained it | delivery (recorded automatically by explain-last) |
| `observed` | User watched/assisted a walkthrough | — |
| `practiced` | User performed it with assistance | evidence ref |
| `independent` | User demonstrated understanding unaided | evidence ref + note |

The CLI refuses level inflation (practiced/independent without evidence,
or downgrades). The Agent completing a task never counts as user proficiency.
Review gaps with `tutrex learning progress list`; practice suggestions use
training environments/labs only.

## Turning it off

Anytime, at any scope — `/learning-off` or `tutrex learning set … --off`.
The Agent then returns to concise task mode immediately.
