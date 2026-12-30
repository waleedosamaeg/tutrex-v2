---
description: Show the verified current project state
agent: tutrex
---

Show the project's verified current state. Run `tutrex status` and present
its summary faithfully: phase, authorization, tasks (completed/open/
blocked/uncertain), sessions, findings by status, conflicts/locks, stop
state, and learned mode. Do not add anything that is not in the output.
If the workspace is not found or state fails integrity checks, report the
error and the recovery path (`tutrex resume`) instead of guessing.
