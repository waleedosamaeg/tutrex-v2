---
description: Inspect all active sessions, tasks, locks, and conflicts
agent: tutrex
---

Show multi-session coordination state. Run `tutrex sessions status`,
`tutrex sessions list`, `tutrex sessions tasks`, `tutrex sessions locks list`,
and `tutrex sessions conflicts`. Summarize: who is doing what, which assets/
resources are reserved, what is blocked, open conflicts and suggested
resolutions, stale sessions needing reconciliation, and budgets/stop state.
Recommendations must respect ownership — never propose hijacking another
session's task without a handoff.
