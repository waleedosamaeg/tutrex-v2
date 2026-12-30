---
description: Enable Learning Mode at an explicitly selected scope
agent: tutrex
---

Enable Learning Mode. Scope from the request: $ARGUMENTS
Interpretation rules: no scope named → ask whether they mean project,
session, or task scope (one short question), unless the conversation makes
it unambiguous. Then run exactly one of:
- `tutrex learning set --scope project --on`
- `tutrex learning set --scope session --on <session-id>`
- `tutrex learning set --scope task --on <task-id>`
Confirm what was set and verify with `tutrex learning show`. Learning Mode
changes explanations only — never permissions or scope.
