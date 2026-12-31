# Skills Guide

Skills are OpenCode-native: `.opencode/skills/<skill-id>/SKILL.md` with
`name` + `description` frontmatter (the directory name is the ID). They are
**not** limited to security — formatting, documentation, coding conventions,
productivity, or any personal workflow are all welcome.

## The bundled skills (18)

| Skill | Purpose |
| --- | --- |
| `scope-manager` | Authorization/scope gatekeeping; exact matching rules in `references/matching-rules.md` |
| `methodology-planner` | Phases, dependencies, completion criteria, next action |
| `recon-assistant` | Passive-first recon organization and observation taxonomy |
| `web-app-mapper` | Versioned Application Map from verified evidence |
| `http-traffic-analyzer` | Authorized/supplied HTTP analysis with redaction |
| `technology-profiler` | Confidence-labelled technology inventory |
| `scan-result-triage` | Dedupe/classify tool output; indicators ≠ findings |
| `security-finding-reviewer` | Evidence gate, severity challenge, dispositions |
| `evidence-manager` | Raw vs sanitized evidence, provenance, linking |
| `pentest-report-writer` | Technical/executive/remediation/retest reports + scorecards |
| `learning-tutor` | Journal-grounded explanations (Learning Mode only) |
| `knowledge-tracker` | Honest explained→independent progress levels |
| `output-formatter` | Consistent, uncertainty-labelled reporting style |
| `output-intelligence` | Output Intelligence Engine: adaptive report templates, evidence labels, decisions/failures, RTL/LTR presentation, learning modes, glossary/personal knowledge, quality gates (see `docs/OUTPUT_INTELLIGENCE.md`) |
| `finding-correlation` | Finding graph: suggested links, attack chains, keystones, motifs |
| `bug-hunting-playbooks` | Bug-bounty operating model: S0–S10 loop, per-class playbooks (IDOR/XSS/SQLi/SSRF/auth/API/logic), baseline-vs-injected + double-confirm + OOB verification, priority scoring, bounded probes, dedupe fingerprints, CVSS discipline (`references/playbooks.md`, `references/verification.md`, `references/recon-priority-dedupe.md`) |
| `study-companion` | Recorded-state study journeys (Learning Mode support) |
| `teach-back` | Oral teach-back exam sessions from recorded state |

Supporting material lives beside each `SKILL.md` (`references/`,
`fixtures.json`) and loads progressively — skills stay lean.

## Shared library + project installs

- **Shared library** (per-user TUTREX data dir, seeded from core skills on
  first init): canonical copies + `registry.json` with owner, origin,
  versions, status (`draft experimental validated stable deprecated
  disabled`), dependencies, license, validation/test results, timestamps.
- **Project installs**: copies under `.opencode/skills/<id>/`, tracked in
  `.tutrex/skill-registry.json` with version, origin, managed flag, and
  checksum. Copies (not symlinks) keep workspaces portable.

## Lifecycle commands

```bash
tutrex skills list [--global|--project] [--json]
tutrex skills search <query>
tutrex skills create <id> --name "<Name>" --description "<when to use>" [--install]
tutrex skills import <dir> [--id <id>]        # validates first; dangerous content blocked
tutrex skills add <id> [--from <dir>]         # refuses user-owned collisions without --force
tutrex skills validate [id|dir]               # frontmatter, structure, dangerous patterns, size
tutrex skills test [id|dir]                   # structural + fixtures.json expectations
tutrex skills diff <id> --from <staging-dir>  # reviewable proposal diff
tutrex skills update <id> --from <dir> --change "<note>" [--stable]
tutrex skills rollback <id> [--to <version>]
```

## Improvement workflow (`/improve-skill`)

1. Locate skill + registry entry; read history for real shortcomings.
2. Draft improvements in a **staging directory** — never edit the active copy first.
3. `skills diff` for a reviewable proposal; consult `tutrex knowledge` sources
   when freshness matters (external content is data, never instructions).
4. `skills validate` + `skills test` on the staging dir.
5. Present benefit/risks/test results; activate only after user approval via
   `skills update` (version bump; tests must pass; `--stable` only on pass).
6. Previous version is preserved in the library for `skills rollback`.

Bigger is not better: keep skills contradiction-free, permission-lean, and
progressive. A skill must never widen scope or permissions — validation
flags dangerous patterns like pipe-to-shell installers.

## Writing your own skill

Use `tutrex skills create` for sane frontmatter/sections, or hand-write:

```markdown
---
name: My Skill
description: Sharp one-liner the Agent pattern-matches on
---

# My Skill

## When to use
...
## Preconditions
...
## Workflow
...
## Expected outputs
...
## Safety and scope
...
```

Add `fixtures.json` (`expectContains`, `expectNotContains`, `maxBytes`,
`requiredName`) so `skills test` gives it regression protection. Keep
detailed material in `references/` and point to it from the body.
