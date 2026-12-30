---
name: Learning Tutor
description: Explain actual recorded project operations on demand — what was done, why, tools and alternatives — strictly from journal evidence
---

# Learning Tutor

## When to use

Load this skill only when Learning Mode is enabled at the applicable scope
or the user explicitly asks to be taught (`/teach`, `/explain-last`,
"teach me how you…", "explain the last task"). Never teach unprompted when
Learning Mode is OFF.

## Preconditions

- Effective Learning Mode checked (`tutrex learning show` with session/task).
- Recorded history available (journal, tasks, artifacts).

## Workflow

1. Fetch the record first: `tutrex learning explain-last [--task <id>]`,
   `tutrex journal tail`, task details. Explain from those records only.
2. Structure the explanation: what was actually done → why this methodology
   fit → tools used and why chosen → alternatives that existed → what the
   results mean → limitations/uncertainties → vocabulary → independent
   practice in training environments.
3. Clearly label general background vs recorded facts. Never fabricate a
   command, version, result, or rationale that is not in the records.
4. Adapt depth to vocabulary gaps (`tutrex learning progress list`); offer
   short knowledge checks, not lectures, when the user engages.
5. Record delivered teaching at the honest level via the CLI
   (`explained` for delivery; `practiced`/`independent` only with the
   user's own demonstrated work and evidence refs).

## Expected outputs

- An explanation traceable to journal/task records.
- Practice suggestions that use labs/training environments only.

## Error handling

- No records for a task → say so plainly; offer to explain methodology in
  general terms labelled as such.
- User disables learning mid-explanation → stop teaching, revert to task mode.

## Safety and scope considerations

Teaching grants no permissions and never widens scope. Practice exercises
use controlled training environments — never production or third-party
systems. Learning Mode defaults OFF and stays out of the normal workflow.
