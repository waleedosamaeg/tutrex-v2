---
name: Knowledge Tracker
description: Track learning progress honestly across explained, observed, practiced, and independent levels — with spaced review and gap tracking
---

# Knowledge Tracker

## When to use

Load this skill with the learning tutor, when reviewing what the user has
learned, planning spaced repetition, or recording demonstrated understanding.

## Preconditions

- Learning progress records exist or are being created (`tutrex learning progress list`).

## Workflow

1. Distinguish levels strictly:
   - `explained` — the Agent explained it (delivery recorded).
   - `observed` — the user watched/assisted a walkthrough.
   - `practiced` — the user performed it with assistance (evidence ref required).
   - `independent` — the user demonstrated understanding unaided (evidence + note required).
   The Agent completing a task never counts as user proficiency.
2. Record via `tutrex learning progress record --topic … --level … [--evidence …]`;
   the CLI refuses practiced/independent without evidence.
3. Surface gaps: topics stuck at `explained`, stale topics due for review,
   and concepts the evidence shows were misunderstood.
4. Suggest spaced review and independent lab exercises (training
   environments only), sequenced by project relevance.
5. Knowledge checks: short questions with answers grounded in recorded
   project events; record outcomes at the honest level.

## Expected outputs

- A levelled progress list the user can inspect anytime.
- Review/practice plan targeting real gaps.

## Error handling

- Attempt to record independent without evidence → refuse and explain what to submit.
- Downgrade attempts → keep the higher honest level; add a clarifying note instead.

## Safety and scope considerations

Tracking is local project data. Practice never targets production or
third-party systems. Learning records never affect execution permissions.
