# Quality Standards (Module 09)

Deterministic first pass: `tutrex output validate --file <report.md>`.

## Weighted criteria

| Criterion | Weight | Who can judge |
|---|---:|---|
| Accuracy and factual grounding | 25% | Evidence/human review (unavailable to automation) |
| Evidence and traceability | 20% | Automatic (labels/sections present) |
| Clarity and readability | 15% | Automatic heuristic (structure) |
| Technical depth | 15% | Model/evidence review (unavailable to automation) |
| Completeness | 15% | Automatic (limitations + next steps present) |
| Learning value | 10% | Automatic (checkpoint present) |

The validator reports the automatic subscore over its own denominator
and labels accuracy/depth `unavailable`. A high automatic subscore
does NOT prove factual correctness; never inflate or hide unavailable
criteria. Finding-level quality lives in `tutrex findings validate`.

## Critical gates (must pass or be disclosed as limitations)

- Claims supported and unverified items correctly labelled?
- Failures disclosed (never hidden in a summary)?
- Commands/paths accurate and untouched by presentation markup?
- Right detail for the audience; language understandable?
- RTL/LTR formatting appropriate; commands isolated?
- Secrets redacted; recommendations consistent with findings?

## Before sending

Fix critical failures or state them explicitly. Keep timestamps,
durations, ids, and counts only when records supply them. Prefer
progressive disclosure over length.
