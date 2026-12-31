---
name: Security Finding Reviewer
description: Review findings and hypotheses for evidence quality and real impact — promote only what the evidence gate passes, reject speculation honestly
---

# Security Finding Reviewer

## When to use

Load this skill to validate findings (`tutrex findings validate`), review
hypotheses before confirmation, prepare reports, and whenever severity or
confidence needs independent challenge. The quality-reviewer subagent uses it.

## Preconditions

- Finding records with evidence refs available (`tutrex findings show`).
- Scope available for authorization checks.

## Workflow

1. Run the evidence gate: `tutrex findings validate <id>` — reproducibility,
   evidence, impact, severity justification, confidence, scope, remediation,
   duplicates. A failed gate means the finding stays suspected/observed.
2. Challenge impact: who is affected, what changes, what mitigations exist,
   is the claimed severity earned by the evidence (not the scanner label)?
3. Separate categories ruthlessly: confirmed vulnerability / validated
   issue / suspected indicator / hypothesis / false positive. Never let
   wording blur them in reports.
4. Check scope correctness and approval provenance for the evidence itself.
5. Recommend disposition per finding: promote (gate passed + watcher
   review), hold (named missing evidence), reject (with reason), or
   merge-as-duplicate. Record via CLI updates (`--promote` only on pass).
6. Review the finding graph (`tutrex findings chains`, `finding-correlation`
   skill): every suggested link needs an explicit confirm/reject decision,
   chains are confirmed only when all nodes are validated AND all hops are
   confirmed, and combined-severity candidates are reviewer judgments —
   never let a chain launder a suspected node into a confirmed impact.
7. Hypotheses follow the same discipline: `confirmed` requires evidence;
   contradicting evidence must be recorded, not hidden.
8. Playbook-grade verification (load `bug-hunting-playbooks`,
   `references/verification.md`): demand the baseline-vs-injected artifact
   pair with a one-sentence differential, a double-confirm repeat, and a
   unique-token OOB callback for blind classes. Challenge severity with
   CVSS 3.1 vectors (computed, never copied from a scanner) and reject the
   known cheap versions: reflected ≠ XSS, error page ≠ SQLi, sequential ids
   ≠ IDOR, CORS `*` on public data ≠ CORS finding, missing header ≠ high.

## Expected outputs

- Per-finding verdicts with named missing pieces.
- Report-quality scorecards (accuracy, reproducibility, evidence, impact,
  severity, root cause, remediation, redaction, duplicates).

## Error handling

- Evidence refs point to missing artifacts → hold, do not promote.
- Severity inflated by tool defaults → downgrade with rationale recorded.

## Safety and scope considerations

Prefer the minimum safe proof necessary to establish impact. Validation
never exceeds authorized scope, approvals, or budgets — and never touches
unrelated users' data or production records.
