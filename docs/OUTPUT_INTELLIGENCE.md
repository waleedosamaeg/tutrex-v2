# Output Intelligence Engine

Every meaningful agent execution should produce three outcomes: a
**professional report**, **verifiable evidence**, and a **learning
opportunity** — without ever making an incomplete or failed operation
look successful.

This is a built-in TUTREX capability, not a download-on-demand extra:
the `output-intelligence` skill ships inside `templates/` (included in
the npm package `files` and in release archives), is installed by
`tutrex init` alongside the other core skills, is seeded into the
shared Skills library, and is discoverable with `tutrex skills list|search`.

Arabic user guide: `docs/OUTPUT_INTELLIGENCE_AR.md`.

## Architecture

| Layer | Where | Responsibility |
|---|---|---|
| Behaviour (skill) | `templates/workspace/.opencode/skills/output-intelligence/SKILL.md` + `references/` | How the Agent reports, labels evidence, teaches, formats RTL/LTR, runs quality gates |
| Deterministic core | `src/output.ts` | Preferences/presets, evidence labels, report templates, learning modes, personal knowledge + glossary schemas, quality/Bidi validation heuristics, learning skeletons from records |
| CLI | `src/commands/output.ts`, wired in `src/cli.ts` | `tutrex output config\|templates\|validate\|learn\|knowledge\|glossary` |
| Storage | Coordination store documents `output`, `outputKnowledge`, `outputGlossary` (schema 1), exported in project-state snapshot | Preferences and opt-in records; local-first, inspectable, deletable |
| Existing systems reused | `report generate`, findings evidence gate, `learning progress`, `knowledge` sources, `decisions append`, redactor | No duplicated mechanisms |

Instruction-only parts (documented as such): RTL/LTR *rendering* quality
in a specific terminal/renderer, accuracy/depth judgement, HTML/PDF
export generation. Markdown is the guaranteed export format; HTML/PDF
are never advertised unless a tool actually produced them.

## Capabilities

- **Smart reports** — six adaptive categories (general, recon,
  vulnerability, development, research, troubleshooting) via
  `tutrex output templates`; Progressive Disclosure (result → evidence → detail).
- **Trust & evidence** — labels VERIFIED / OBSERVED / INFERRED /
  UNVERIFIED / FAILED / NOT TESTED / NOT APPLICABLE; hypotheses are
  never confirmed vulnerabilities; only real metadata is attached.
- **Decisions & failures** — decision fields (Decision, Reasoning,
  Alternatives, Trade-offs, Constraints, Outcome, Lesson) via
  `decisions append`; failure categories with confirmed-vs-hypothesised
  root cause; failures are never hidden in summaries.
- **Timeline & reproducibility** — planned vs actual steps; timestamps
  only when records supply them; commands/tools/files/validation recorded
  where available; no auto-rerun of sensitive operations.
- **Multilingual RTL/LTR** — Arabic explanations with English technical
  terms preserved by default; short terms inline in code, long phrases,
  sentences, commands, URLs, paths, IPs and logs isolated; no Bidi
  controls (U+2066–U+2069) in code/commands/paths/URLs/evidence.
  12 fixture scenarios in the skill's `tests/rtl-ltr-fixtures.json`.
- **Learning** — modes explain / teach-me / quiz-me / challenge-me /
  compare / deep-dive / review (`tutrex output learn`), levels
  beginner→expert; skeletons are built strictly from recorded
  task/journal data and end with a knowledge checkpoint.
- **Personal knowledge & glossary** — versioned, opt-in records
  (`tutrex output knowledge|glossary`). Statuses read→explained→
  practiced→tested→demonstrated are evidence-gated; reading never
  counts as mastery. `output knowledge review` recommends topics that
  are only read/explained. English terms are preserved verbatim.
- **Quality gates** — `tutrex output validate --file <report.md>`
  (weights: accuracy 25, evidence 20, clarity 15, depth 15,
  completeness 15, learning 10). Accuracy/depth are reported
  `unavailable` to automation; a pass never proves correctness.
  Critical gates: secret leakage, VERIFIED claims without evidence,
  hidden failures, Bidi controls in code.
- **Privacy/security** — local-first storage, opt-in persistence
  (default OFF; enabling is explicit), inspect/delete commands,
  secret redaction always on (cannot be disabled), no telemetry.
- **Multi-audience** — developer / security-engineer / beginner /
  manager / auditor presentations over identical facts.

## Preferences & presets

`tutrex output config` shows; `tutrex output config set …` changes
(also accepted without the word `set` when flags are present).
Presets: `balanced` (default), `concise`, `deep-dive`, `learn`,
`executive`, `raw`. Defaults: language `ar-en-terms`, detail
`adaptive`, learning level `intermediate`, evidence/RTL/citations on,
tables/diagrams `when-useful`, redaction always on, persistent
learning history **off (opt-in)**. An explicit request in the current
conversation (e.g. "in English, briefly") outranks stored defaults.

## For users (quick start)

```bash
tutrex init my-project && cd my-project && opencode
# inside OpenCode: load the output-intelligence skill, or use /output
tutrex output templates --category recon
tutrex output learn --mode teach-me --task <id>
tutrex output config set --persistence on
tutrex output glossary add --term Nmap --definition "Network mapper" --arabic "أداة فحص المنافذ"
tutrex output validate --file .tutrex/reports/technical-2026-12-31.md
```

Existing projects: re-run `tutrex init <dir>` — the skill is added via
the manifest/checksum mechanism, user skills are preserved, modified
managed files are backed up first, and a pre-existing foreign skill
with the same id is a reported conflict (never silently overwritten).

## For developers

- Modify behaviour: edit the skill under `templates/workspace/.opencode/skills/output-intelligence/`
  (keep `SKILL.md` lean; detail in `references/`; keep the
  When to use / Preconditions / Workflow / Safety sections the
  validator expects). Test with `tutrex skills validate|test output-intelligence`.
- Add a report category: extend `REPORT_CATEGORIES`/`REPORT_TEMPLATES`
  in `src/output.ts` + `references/report-templates.md` + tests.
- Add a learning feature: extend `LEARNING_MODES`/`buildLearningSkeleton`
  in `src/output.ts`; keep skeletons grounded in supplied records.
- RTL/LTR tests: extend `tests/rtl-ltr-fixtures.json` (keep 12+ scenarios)
  and `test/output-intelligence.test.mjs`.
- Deterministic logic belongs in `src/output.ts`; Agent judgement
  belongs in the skill. Never advertise a CLI capability that is inert.
- Versioning: template changes bump `TEMPLATE_VERSION` (`src/version.ts`);
  skill lifecycle changes go through `skills diff/test/update/rollback`.
  Schema migrations for `output*` documents must be additive and safe.

## Limitations (honest)

- RTL/LTR *rendering* depends on the terminal/renderer; the validator
  checks structural rules, not pixels.
- Accuracy and technical-depth quality criteria are unavailable to
  automation by design.
- HTML/PDF export is guidance-only; Markdown is the implemented format.
  Mermaid may be embedded as text.
- Personal-knowledge relationships are lightweight lists, not a graph database.
- Cross-platform verification: tested where the test suite runs
  (Windows locally); Linux/macOS behaviour follows the existing
  template/init mechanisms and is exercised in CI configuration, not
  claimed as locally verified here.
