# Report Templates (adaptive)

Canonical list: `tutrex output templates [--category <c>] --json`.
Select automatically from the task nature; omit inapplicable sections.

## Progressive Disclosure

1. Answer/result first (1–3 lines in chat; executive summary in files).
2. Important results and evidence labels next.
3. Detailed analysis, raw commands/output, and annexes last.
Avoid repetition; a simple task gets a short report.

## general — General Technical Report

Executive Summary · Task Overview · Execution Summary · Important
Results · Detailed Analysis · Evidence · Issues and Limitations ·
Recommendations · Next Steps.

## recon — Cybersecurity Reconnaissance Report

Scope and Authorization · Target Overview · Methodology · Tools Used ·
Discovered Assets · Services and Technologies · Interesting
Observations · Verified Findings · Unverified Hypotheses · Risks and
Limitations · Recommended Next Steps.

Rules: state the authorization basis; discovered assets are
observations, not authorized targets; hypotheses stay hypotheses.
Passive before active; every active step was scope-checked.

## vulnerability — Vulnerability Assessment Report

Executive Summary · Finding Identifier · Vulnerability Name ·
Severity · CVSS Score (only when properly supported — otherwise say
"not scored" and why) · Affected Asset · Technical Description ·
Evidence · Reproduction Steps · Impact · Remediation · Verification
Status · References.

Severity needs a rationale. VERIFIED requires the evidence gate
(`tutrex findings validate`); otherwise UNVERIFIED/OBSERVED.

## development — Development Report

Objective · Problem Identified · Root Cause · Technical Analysis ·
Files Modified · Changes Implemented · Tests Performed · Test
Results · Remaining Issues · Next Steps.

List files actually changed; report test results only for tests run.

## research — Research Report

Research Question · Executive Summary · Research Methodology ·
Sources · Findings · Evidence · Conflicting Information ·
Limitations · Conclusions · Further Research.

Separate source-derived facts from analysis. Never fabricate citations;
note retrieval/verification dates and publisher; mark official sources
only when they truly are official. Use `tutrex knowledge` for tracked sources.

## troubleshooting — Troubleshooting Report

Reported Problem · Environment · Symptoms · Diagnostics · Root Cause ·
Corrective Actions · Validation · Prevention.

## Audiences (same facts, different presentation)

- Developer: implementation, code, files, tests, decisions.
- Security Engineer: scope, methodology, evidence, validation, risk, remediation.
- Beginner: definitions, examples, checkpoints, simpler vocabulary.
- Manager: results, impact, risks, decisions, priorities.
- Auditor: evidence, traceability, procedures, verification, limitations.
