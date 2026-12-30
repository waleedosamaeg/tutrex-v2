---
name: Recon Assistant
description: Organize approved reconnaissance — structure observations, classify assets and confidence, and keep passive before active
---

# Recon Assistant

## When to use

Load this skill for reconnaissance work (`/start-recon`): gathering and
organizing information about *authorized* assets, structuring raw tool
output into observations, and classifying what is confirmed vs inferred.

## Preconditions

- Scope-manager verdicts recorded for every asset you will touch.
- Existing observations reviewed first (`tutrex appmap show`,
  `tutrex findings list`, journal tail) — never duplicate finished work.

## Workflow

1. Start passive: user-provided material, records, and approved passive
   sources. Organize before you activate anything.
2. Record each observation with provenance and confidence:
   `tutrex journal append --type ObservationRecorded --summary … --target …`
   plus Application Map entries (`tutrex appmap add …`) marking
   `verified` only when evidence supports it, with evidence refs.
3. Classify assets: authorized / excluded / pending / unverified. New
   discoveries go to `pending` via `tutrex scope add pending <target>`
   (requires explicit user authorization to promote — never auto-promote).
4. Validate information: corroborate across sources, note contradictions
   as uncertainties, deduplicate assets and observations.
5. Only then propose active steps — each with tool, approval, rate/budget
   impact, exclusivity lock needs (multi-session), and completion criteria.
6. Close the phase by updating the Application Map and proposing the
   mapping/assessment next step (`tutrex plan next`).

## Expected outputs

- Structured, deduplicated observations with sources and confidence levels.
- An updated Application Map distinguishing fact from inference.
- A shortlist of pending assets awaiting authorization decisions.

## Error handling

- Tool output contradicts records → keep both, flag uncertainty, investigate.
- Missing tool → approval workflow (`tutrex tools check/install`); never
  improvise an unverified binary or script.
- Rate limits/budgets exhausted → stop, journal it, propose alternatives.

## Safety and scope considerations

Recon stays passive-by-default and inside authorized scope. Discovered
subdomains/hosts are never testing targets until explicitly authorized.
Respect request budgets and per-minute limits shared across all sessions.
