# Technical Report — Example (Development)

## Executive Summary

The workspace templates now include the Output Intelligence skill. Status: VERIFIED by the test suite run recorded in the task journal.

## Objective

Add a bundled skill plus deterministic output tooling without breaking existing installs.

## Files Modified

- `templates/workspace/.opencode/skills/output-intelligence/SKILL.md` (new)
- `src/output.ts`, `src/commands/output.ts`, `src/cli.ts` (new/wired)

## Tests Performed

- `npm test` — results are reported from the actual run output, never pre-filled here.

## Evidence

- OBSERVED: `tutrex output templates --category recon` prints the recon template.
- VERIFIED: a finding is VERIFIED only after `tutrex findings validate` passes; otherwise UNVERIFIED.

## Issues and Limitations

- HTML/PDF export is guidance-only in this skill; Markdown is the guaranteed format (NOT TESTED for HTML/PDF).
- Accuracy/depth quality criteria remain human-reviewed (unavailable to automation).

## Recommendations and Next Steps

1. Run `tutrex output validate --file <report.md>` before sharing a report.
2. Record decisions with `tutrex decisions append` as you go.

## Knowledge Checkpoint

Question: why does a passing `output validate` not prove a report is factually correct?
