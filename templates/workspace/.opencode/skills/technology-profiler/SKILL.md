---
name: Technology Profiler
description: Organize technology observations with confidence levels — frameworks, languages, servers, and versions — without overstating fingerprint certainty
---

# Technology Profiler

## When to use

Load this skill when fingerprinting technologies for authorized assets or
supplied artifacts: server/framework identification, version hints, and
technology-driven hypothesis/coverage prioritization.

## Preconditions

- Authorized scope for any live probing; passive/header-only evidence first.
- Existing profiler entries reviewed to avoid duplicates (`tutrex appmap show`).

## Workflow

1. Collect signals passively first (headers, error shapes, cookies, file
   conventions, user-provided architecture docs). When the harness
   self-reports a browser, isolated-browser observation of the authorized
   app adds legitimate signals (bundle/framework artefacts, error pages,
   network endpoints the app itself calls) — record each with its signal
   and confidence exactly like header evidence; never log in with personal
   credentials or use a real user profile by default.
2. Record each technology with a confidence level and its supporting signal:
   `confirmed` (direct evidence), `probable` (strong inference),
   `possible` (weak hint). Use `tutrex appmap add --section technologies`.
3. Corroborate or downgrade when signals conflict; versions are guesses
   unless evidenced — say so. Outdated-version claims require a source.
4. Link technologies to hypotheses and coverage domains (e.g. framework-
   specific auth/session behaviour) via knowledge sources, verifying
   freshness for anything version-specific.
5. Feed prioritization: sensitive stacks + high-confidence outdated
   components deserve earlier, careful validation — still evidence-gated.

## Expected outputs

- A technology inventory with per-item confidence and evidence refs.
- Hypotheses seeded from technology-specific risk areas.

## Error handling

- Fingerprint ambiguity → record multiple candidates with confidences.
- Version unknown → record "unknown" (unverified); never invent versions for CVE matching.

## Safety and scope considerations

Active fingerprinting stays within scope, budgets, and approvals. Technology
identification alone is not a finding; version-based claims need corroborated
evidence before they influence severity.
