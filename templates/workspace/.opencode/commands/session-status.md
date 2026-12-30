---
description: Show this session's registration, task, and synchronization status
agent: tutrex
---

Report this session's coordination status. Identify this session (from
$ARGUMENTS if given, else the registered CLI session in this conversation),
run `tutrex sessions inspect <id>` and `tutrex sessions heartbeat <id>`,
then summarize: status, assigned task, locks held, last sync, and anything
stale. If not registered, register first (`tutrex sessions register`) and
say so. Refresh shared state before any significant decision.
