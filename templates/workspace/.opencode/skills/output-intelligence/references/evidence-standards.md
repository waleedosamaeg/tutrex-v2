# Evidence Standards & Trust Labels

| Label | Meaning |
|---|---|
| VERIFIED | Supported by an actual validation step (e.g. evidence gate passed) |
| OBSERVED | Directly observed in available output |
| INFERRED | Logical conclusion from available evidence |
| UNVERIFIED | Not independently confirmed |
| FAILED | Attempted operation failed |
| NOT TESTED | No validation attempt was made |
| NOT APPLICABLE | Classification does not apply |

## Rules

- Observed ≠ verified. Different responses to different inputs are an
  observation; they do not by themselves prove a vulnerability class.
- Every important claim carries a label and available evidence:
  source tool, command/operation, execution or task id, file path,
  line number, timestamp, output excerpt, validation method.
  Include only metadata that actually exists — never invent ids,
  timestamps, commands, or validation results.
- Finding shape for unverified items:

  > Finding: Potential SQL Injection — Status: UNVERIFIED
  > Observed: responses differed for different inputs.
  > Not established: this does not independently prove SQL Injection.
  > Next validation: authorized, controlled validation (state it).

- Safeguards: no fabricated results; no severity without rationale;
  attempted ≠ completed; HTTP behaviour alone is not proof of a
  vulnerability; contradictory evidence is reported, not hidden.
- The deterministic gate is `tutrex findings validate`; this skill's
  labels must stay consistent with it. `tutrex output validate`
  checks presentation gates (secrets, evidence labelling, hidden
  failures, Bidi-in-code) — it does not verify facts.
- Uncertainty is a deliverable: state what is unknown, what would
  resolve it, and who/what is needed. Prefer a short honest
  UNVERIFIED over a polished unsupported VERIFIED.
