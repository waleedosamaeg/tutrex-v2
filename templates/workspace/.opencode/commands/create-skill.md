---
description: Scaffold a new user Skill in the shared library
agent: tutrex
---

Create a new Skill for: $ARGUMENTS
Agree on a kebab-case ID, display name, and a sharp `description` (this is
what the Agent pattern-matches on). Scaffold it:
`tutrex skills create <id> --name "<Name>" --description "<when to use>"`,
then fill in activation conditions, preconditions, workflow, outputs,
error handling, and safety/scope notes (load references progressively, not
one giant file). Validate + test before installing:
`tutrex skills validate <id>`, `tutrex skills test <id>`, then
`tutrex skills add <id>` when approved. Skills are not limited to security.
