# Decisions, Failures, Timeline & Reproducibility

## Decision record

Persist meaningful choices: `tutrex decisions append --title <t> --rationale <r>`.

| Field | Content |
|---|---|
| Decision | What was selected? |
| Reasoning | Reproducible technical rationale from records |
| Alternatives | Other approaches that existed |
| Trade-offs | Advantages/disadvantages |
| Constraints | Scope, time, tooling, evidence limits |
| Outcome | What actually happened |
| Lesson | What the user can learn |

Report available evidence and concise rationale; never pretend to
expose hidden internal reasoning. If rationale was not recorded, say so.

## Failure record

Categories: environment-error, configuration-error, permission-error,
dependency-error, network-error, logic-error, tool-failure,
validation-failure, unknown-cause (`tutrex output templates --json`).

For each failure: what failed, where, supporting evidence, confirmed
root cause vs remaining hypotheses, how to reproduce, how to correct,
how to prevent. Never conceal failures in summaries; FAILED is a label,
not an embarrassment to edit away.

## Execution timeline

For complex work: initialization → environment analysis → scope
validation → execution → error handling → validation → reporting.
Mark planned vs actual steps distinctly. Include timestamps/durations
only when records supply reliable values — never invent durations.

## Reproducibility

Where available record: commands, tools+versions, relevant config,
environment, files created/modified, dependencies, preconditions,
validation procedure, expected vs actual outcome. Give a safe
reproduction procedure; never auto-rerun destructive or
security-sensitive steps — authorization + approval first.
Redact secrets from anything stored or shared.
