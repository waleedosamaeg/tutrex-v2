---
name: Finding Correlation
description: Correlate findings into a validated attack graph — review suggested links, confirm or reject them with rationale, challenge candidate chains, validate keystones first, and never let a chain launder suspected findings into confirmed ones
---

# Finding Correlation

## When to use

Load this skill after triage records suspected findings, before validation
and reporting, whenever a new finding might unlock an earlier one, at the
start of work on an asset/component (`findings context`), and when planning
what to validate next (`findings chains`, keystone guidance in `plan next`).

## Preconditions

- Scope/authorization verified (scope-manager) — correlation never widens it.
- Findings recorded as *suspected* first (`tutrex findings create`), with
  `kind`, `tags`, `cwe`, `endpoint`, `observedAsRole` where known.
- Capabilities recorded with canonical names (`--precondition`,
  `--grants`): anonymous, authenticated-session, low-privileged-user,
  privileged-user, admin-access, session-token-known, token-of-other-user,
  object-ids-known, internal-network-reach, cloud-metadata-access,
  file-read, source-known. Aliases (incl. Arabic) normalize automatically.

## Workflow

1. **Start informed.** Before testing an area, run
   `tutrex findings context --asset <asset> [--task <id>]` and read the
   ruled-out/dead-end entries — do not re-investigate what was already
   rejected without new evidence (record that evidence first).
2. **Record completely.** Every creation (`findings create`) prints
   deterministic link suggestions (precondition-match, same root cause,
   same CWE, shared hypothesis…). Suggestions are stored as
   `status=suggested` — never auto-confirmed.
3. **Decide every suggestion.** For each suggested link: read both findings,
   challenge the direction and the claimed capability transfer, then
   `findings links --accept <id> --rationale "..."` only with a real reason
   (evidence refs welcome), or `--reject <id> --note "..."`. Rejections are
   kept as negative knowledge. Backfill older projects with
   `tutrex findings suggest`; propose semantic links the rules missed via
   `tutrex findings link <from> --to <to> --type enables` (starts suggested).
4. **Challenge chains.** Run `tutrex findings chains`: verify reachability
   from the declared starting state, hop direction, and cycles. Chains
   marked ★sensitive touch sensitive AppMap components/data (findings join
   the map via `--component`/`--component-id`; map entries carry
   `--sensitivity`) and are prioritized first — validate/repair those paths
   before equally-confident chains on low-value surface. Export the picture
   anytime with `tutrex findings chains --format dot|mermaid [--out <file>]`;
   technical/executive/remediation reports embed the Mermaid diagram of the
   top chains automatically. A chain is
   confirmed only when every node is validated/confirmed AND every hop is
   confirmed — otherwise it stays a candidate, and its combined severity is
   a candidate for reviewer judgment, never a finding upgrade. Unreachable
   or cyclic output means a link is probably wrong: fix the link, not the
   report wording.
5. **Validate keystones first.** `plan next` prioritizes a suspected
   keystone that unlocks/kills a chain. Turn important candidate chains and
   precondition gaps into hypotheses/tasks with completion criteria
   (`hypotheses create`, `tasks create --depends-on …`) so validation is
   ordered work, not a note nobody acts on.
6. **Pin sparingly.** `findings chain pin` only chains you have reviewed
   end-to-end; pinning records an assessment, and live status is recomputed
   on every `chain list/show`.
7. **Close the loop.** On retest, re-verify chains end-to-end: fixing a node
   must actually break the chain. Record false positives/rejections so the
   graph's negative knowledge survives sessions and compaction.

## Expected outputs

- A link graph where every suggested link has an explicit
  confirm/reject decision with rationale.
- Candidate vs confirmed chains clearly separated in
  `tutrex findings chains` and in reports (`report generate`).
- Keystone-first validation order reflected in tasks/`plan next`.

## Error handling

- Suggestion noise: reject with a note; do not lower thresholds globally —
  the reject record itself stops re-suggestion of that exact pair.
- Conflicting judgments between sessions: the link stays suggested until a
  reviewer/agent decides with rationale; the journal keeps both positions.
- Missing capabilities on old findings: enrich via `findings update
  --precondition/--grants/--tag/--cwe`, then `findings suggest`.

## Safety and scope considerations

Correlation is analysis over already-authorized, in-scope records. Link and
chain validation steps are ordinary testing actions: each still needs
scope checks, approvals, and budgets like any other. A plausible chain is
a hypothesis to test safely — never permission to exceed scope, and never
evidence by itself.
