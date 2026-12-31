# Methodology

Penetration testing is a structured, adaptive process — not a command list.
TUTREX maintains an evolving methodology plan in the coordination store
(`methodology` document + tasks), exported into every snapshot.

## Plan contents

Per task/phase: objective, current phase, preconditions, scope assets,
methodology steps, required tools, expected outputs, completion criteria,
dependencies, approvals, unresolved questions, and recommended next actions.
Phases in a fresh workspace: `setup` (authorization & scope) → `recon`
(passive first) → `mapping` → `assessment` (hypothesis-driven) →
`validation` → `reporting` → `retest`. The sequence adapts to the project;
deviations are recorded decisions, not silent skips.

## Dependency honesty

- **Mandatory** prerequisites (authorization granted, scope matched,
  predecessor tasks completed, approvals) block execution in the CLI
  (`tasks claim` enforces dependencies and ownership).
- **Recommended** steps strongly advised; skipping needs a recorded rationale.
- **Optional** improvements never block.

Out-of-order requests (e.g. active recon before passive organization) get a
respectful challenge: what's missing, why it matters, the recommended first
step, alternatives — and the hard boundaries (scope/safety) that no
methodology choice can override.

## Next Best Action (deterministic core + Agent judgment)

`tutrex plan next` computes, from recorded state only, in priority order:

1. Project stopped → clear stop first.
2. Authorization not granted → record authorization/scope.
3. Open conflicts → resolve/serialize.
4. Sessions needing reconciliation → verify before resuming.
5. Blocked tasks → unblock the critical path.
6. Uncertain tasks → verify outcomes before repeating anything.
7. Hypotheses needing evidence (priority-scored) → gather evidence.
8. Finding graph: a suspected keystone inside a candidate attack chain →
   validate that finding first (it unlocks/kills the chain); otherwise
   suggested finding links awaiting a confirm/reject decision → review them.
9. Suspected findings → run the evidence gate.
10. Phase `recon` with granted authorization but **no completed recon runs
    recorded** → `tutrex capabilities plan --profile recon-passive`
    (explainable sources/fallbacks/egress/budgets from recorded state).
11. Coverage gaps in the current phase → plan the highest-value domain.
12. Outstanding tasks → continue the oldest in-progress/pending task.
13. Otherwise → the phase-appropriate starter step.

The Agent explains this recommendation (or argues a better one with reasons
recorded via `tutrex decisions append`). `/next` surfaces the same logic.

## Hypothesis-driven hunting

Hypotheses (component, security property, rationale, evidence for/against,
preconditions, confidence, risk impact×likelihood, validation cost,
proposed safe validation, approvals, completion criteria) are scored as
`confidence × impact × likelihood / cost` and worked in that order.
States: `proposed → investigating → needs-evidence → confirmed/rejected/
inconclusive`. Confirmation requires evidence references; contradicting
evidence is recorded, never hidden. Hypotheses are not findings.

## Business logic & authorization analysis

Generic scanning cannot see workflow/state-transition/role-consistency
issues. TUTREX prioritizes those via the Application Map (roles, workflows,
trust boundaries, sensitive data) and coverage domains
(`business-logic`, `authorization`), using only explicitly provided test
accounts/fixtures. Production records and other users' data are never touched.

## Coverage intelligence

The seeded matrix follows OWASP WSTG 4.2 / ASVS 5.0 / API Security 2023
headings with per-domain status (`not-reviewed` … `unable-to-assess`),
evidence, related findings, exclusion reasons, remaining work, and risk
priority. Reference freshness is tracked via knowledge sources
(`tutrex knowledge`). Completing a checklist never proves security;
coverage prioritizes where to look next.

## Completion discipline

A task is complete only when its recorded completion criteria are met —
never merely because a command exited 0. Uncertain outcomes are marked
`uncertain` and verified before repetition.
