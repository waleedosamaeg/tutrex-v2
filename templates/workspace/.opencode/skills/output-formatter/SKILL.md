---
name: Output Formatter
description: Keep Agent output consistent and readable — structured findings, honest uncertainty labels, and concise explanations with detailed records behind them
---

# Output Formatter

## When to use

Load this skill for any substantial user-facing summary: status reports,
recommendations, findings presentations, and report drafts.

## Preconditions

- Facts come from records (`tutrex status/resume/plan next`, findings,
  journal) — formatting never invents content.

## Workflow

1. Lead with the answer/recommendation, then supporting detail.
2. Structure with short headings/bullets; tables for comparisons
   (findings by severity, tasks by status, sessions by owner).
3. Label epistemic status explicitly: confirmed / suspected / unverified /
   unknown. Keep suspected items visually and verbally separate.
4. Numbers must be traceable (counts from CLI output, IDs quoted exactly,
   paths as-is). Dates/times from records, not memory.
5. Redact secrets in anything destined for persistence or reports.
6. Keep chat concise; push depth into records/reports and link to them.
7. Recommendations include rationale, alternatives, risks, and approvals —
   briefly in chat, fully in the journal when significant.

## Expected outputs

- Readable, consistent summaries that match recorded state exactly.

## Error handling

- Recorded state unavailable → format the error honestly, no filler claims.
- Conflicting records → present both, flagged as a conflict/uncertainty.

## Safety and scope considerations

Formatting never upgrades suspected→confirmed, never hides scope problems,
and never exposes credentials. Uncertainty labels are a safety feature.
