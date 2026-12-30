---
description: Restore project context and identify unfinished work
agent: tutrex
---

Restore context from durable state (not conversation). Run `tutrex resume`.
Then, before doing new work: verify scope, register/heartbeat this session
(`tutrex sessions register/heartbeat`), reconcile unfinished/uncertain
tasks and open conflicts, and state the recommended next action. Load the
scope-manager skill if any target work is involved.
