---
name: Methodology Planner
description: Plan testing phases with dependencies and completion criteria, review methodology fit, and recommend the next best action from recorded state
---

# Methodology Planner

## When to use

Load this skill to plan any significant task or phase, when the user asks
where to start/what next, when a request arrives out of order, and for
`/review-methodology` and `/next`. Also load it to re-plan after new evidence.

## Preconditions

- Current state loaded (`tutrex resume`, `tutrex plan show`).
- Scope verified by the scope-manager skill before any target work is planned.

## Workflow

1. Establish position: phase, completed/outstanding tasks, coverage state,
   hypotheses, findings, blockers, conflicts (`tutrex plan next` gives the
   deterministic recommendation — start there, then reason beyond it).
2. Design the plan adaptively (phases are a checklist of concerns, not a
   rigid sequence): setup/authorization → passive recon → asset organization
   → application mapping → approved active assessment → analysis/validation
   → reporting → retest. Skip or reorder only with a recorded rationale.
3. For each step record: objective, preconditions, scope assets, tools,
   expected outputs, completion criteria, dependencies, approvals needed,
   unresolved questions. Create tasks with `tutrex tasks create` so the
   plan survives compaction.
4. Classify dependencies honestly:
   - **Mandatory** (authorization, scope, prerequisites) — hard blockers.
   - **Recommended** — strongly advised; skipping needs a recorded reason.
   - **Optional** — improvements, never blockers.
5. Reassess continuously: new evidence reprioritizes hypotheses, coverage
   gaps, and tasks. Include finding-graph state (`tutrex findings chains`):
   suspected keystones that unlock candidate attack chains outrank isolated
   suspected findings, precondition gaps become hypotheses/tasks, and
   ruled-out findings/links are dead ends not to re-plan. After significant
   work, self-review: fit? better alternatives? uncertainties? missing
   tasks? skill improvements?
6. End every planning interaction with one recommended next action, why,
   alternatives, and required approvals — grounded in recorded state.

## Expected outputs

- A phased plan persisted as tasks + methodology doc (via CLI).
- `tutrex plan next` recommendation, explained and (if you disagree)
  challenged with reasons recorded via `tutrex decisions append`.

## Error handling

- No recorded plan → propose the setup phase first; do not invent history.
- Premature user request → name the missing prerequisites, recommend the
  earlier step, offer alternatives; never override scope/safety to comply.
- Conflicting sessions/tasks → route through coordination (locks/conflicts)
  instead of planning around them silently.

## Safety and scope considerations

Plans never authorize work: authorization + scope checks gate execution,
not planning. Active steps always list their approvals. Optimize for
evidence quality and reproducibility, not command volume or checklist size.
