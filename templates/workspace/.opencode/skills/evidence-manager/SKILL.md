---
name: Evidence Manager
description: Organize, redact, and link evidence to findings — raw artifacts separated from sanitized summaries, secrets never persisted
---

# Evidence Manager

## When to use

Load this skill whenever artifacts are produced: tool output, captures,
screenshots references, logs, or anything a finding will cite.

## Preconditions

- The producing task was authorized; provenance (tool, version, time,
  approval) is recorded or recordable.

## Workflow

1. Store raw artifacts under `.tutrex/evidence/raw/<task-or-finding-id>/`
   (git-ignored by default). Never commit raw sensitive evidence.
2. Produce sanitized summaries for reference: credentials, tokens, cookies,
   authorization values, and personal data redacted. The tutrex CLI redacts
   journal/findings text automatically — still scan artifacts before linking.
3. Link evidence to findings/hypotheses with stable refs
   (`tutrex findings update --evidence <ref>`), one ref per artifact.
4. Record provenance per artifact (source tool + version, target ref,
   timestamp, task/session) via `tutrex journal append --artifact <ref>`.
5. Verify links resolve before reporting; broken refs block promotion.
   "Resolve" means the file exists on disk under `.tutrex/evidence/` right
   now (check, don't assume) — a ref string typed from memory is not
   evidence. For bug candidates keep the baseline + injected pair together
   under one task folder so the gate reviewer sees the differential without
   hunting.
6. Retention: keep only what continuity and reports need; flag raw material
   for user-directed disposal when the assessment closes.

## Expected outputs

- Evidence inventory with provenance, redaction status, and finding links.
- Sanitized summaries safe to quote in reports.

## Error handling

- Secret discovered in an artifact → redact/quarantine, warn user, journal it.
- Artifact provenance unknown → label unverified; do not cite as proof.

## Safety and scope considerations

Evidence handling is local-only by default: no uploads, no external
transmission by TUTREX, no secrets in journals/reports/git. Raw evidence
paths require approval to read (permissions) because they may be sensitive.
