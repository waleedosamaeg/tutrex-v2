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
3. Produce a phased plan by question (subdomains/certs, historical URLs,
   passive hosts/services, live tech, JS routes, content discovery):
   passive gathering → asset organization/validation
   → application mapping → (only with approvals) active assessment → analysis.
4. Identify required capabilities (executables, datasets like the shared
   SecLists, external services, harness browser/web); run
   `tutrex tools check [--kind <kind>] [--location <loc>]` and review
   `tutrex recon runs` for fresh coverage. Use the approval workflow for
   anything missing (exact argv/source/size shown; services need recorded
   per-service opt-in, keys env-name only; submit-content egress never by
   default). Create and claim tasks via the CLI.
5. Begin with the recommended safe (passive) phase; route every tool
   output through `tutrex recon ingest` (deterministic, deduped,
   run-registered) and journal everything.
User focus for this session: $ARGUMENTS
