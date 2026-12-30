---
description: Persist a durable checkpoint of project state
agent: tutrex
---

Create a checkpoint now. Run `tutrex checkpoint --note "<brief reason>"`
(reason: $ARGUMENTS, or "manual checkpoint"). Report the backup path and
event sequence it confirms. This is the correct action before compaction,
session switches, long breaks, and risky operations. Do not claim state is
saved unless the CLI command succeeds.
