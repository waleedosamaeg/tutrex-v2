---
description: Start a structured reconnaissance planning workflow
agent: tutrex
---

Start reconnaissance properly — do not fire commands blindly. Load the
scope-manager, methodology-planner, and recon-assistant skills. Steps:
1. `tutrex resume` + `tutrex scope check` for the intended assets; if
   authorization is not granted or scope is empty, stop and explain what
   must be recorded first.
2. Inventory what recon information already exists (Application Map,
   findings, journal); identify gaps and unverified observations.
3. Produce a phased plan: passive gathering → asset organization/validation
   → application mapping → (only with approvals) active assessment → analysis.
4. Identify required tools; run `tutrex tools check`; use the approval
   workflow for anything missing. Create and claim tasks via the CLI.
5. Begin with the recommended safe (passive) phase and journal everything.
User focus for this session: $ARGUMENTS
