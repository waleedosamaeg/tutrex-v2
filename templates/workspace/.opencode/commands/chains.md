---
description: Show derived attack chains, keystones, gaps, and pending finding-link suggestions
agent: tutrex
---

Show the finding graph. Run `tutrex findings chains` (and
`tutrex findings links --status suggested`). Present: confirmed vs candidate
chains (never blur them), the top keystone to validate or fix first,
precondition gaps worth turning into hypotheses, any cycles to fix, and
suggested links awaiting a confirm/reject decision. Load the
`finding-correlation` skill for the decision workflow. A candidate chain is
a hypothesis to validate within scope — not a confirmed vulnerability.
