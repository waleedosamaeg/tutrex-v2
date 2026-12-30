---
description: Hand a task off between sessions with full context
agent: tutrex
---

Perform a clean session handoff for: $ARGUMENTS
Steps: `tutrex resume` to capture current state; summarize objective,
progress, artifacts, blockers, locks held, and next step; then
`tutrex tasks handoff <task> --from <session> --to <session>` and
`tutrex journal append --type HandoffCompleted`. The receiving session must
revalidate scope and task ownership before continuing. Never hand off by
editing state files directly.
