---
description: Explain the last recorded task from actual execution history
agent: tutrex
---

Explain the last recorded task using only recorded history. Run
`tutrex learning explain-last` (optionally `--task <id>` from $ARGUMENTS).
Present what was done, the recorded sequence, tools/artifacts referenced,
and explicitly label anything not in the records as unknown. Do not invent
commands, results, or rationale. Learning Mode must not be assumed on —
this command works regardless, because the user explicitly asked.
