# Study Journey (`/study`)

Turn a finished engagement into a taught writeup: one self-contained HTML file
that walks the whole recorded journey — what happened, why, what it means,
what stayed unverified, and questions to test yourself. Works the same when
the hunt found confirmed vulnerabilities and when it was clean.

## Usage

```bash
# Deterministic file (no Agent narrative): timeline, diagrams, finding
# lessons / clean-hunt section, coverage gaps, and templated quiz questions.
tutrex study generate
tutrex study generate --lang en --level beginner
tutrex study generate --task T-recon-1            # scope timeline to one task
tutrex study generate --sanitize-for-sharing      # replace target identifiers (publishable copy)
tutrex study generate --json

# The taught version: the Agent reads all recorded state, writes a narrative
# JSON (see the study-companion skill), and the CLI renders + validates it.
tutrex study generate --narrative .tutrex/study/narrative.json --lang ar-en-terms

# One bounded pack for the Agent (timeline, gate verdicts, chains, gaps,
# AppMap, priority learning queue, quiz blueprint) — start /study here:
tutrex study context --json

# Growth section vs the previous study, and Anki flashcards for repetition:
tutrex study generate --compare .tutrex/reports/study/study-<date>.manifest.json
tutrex study flashcards --narrative .tutrex/study/narrative.json
```

Or in OpenCode: `/study [en|ar|ar-en-terms|mixed] [level] [task-id]` — the
`study-companion` skill drives the Agent half of the workflow.

Defaults: language/level come from the project output config
(`tutrex output config`), whose shipped default is `ar-en-terms` (Arabic
explanations with English technical terms, RTL rendering). Output defaults to
`.tutrex/reports/study/study-<date>-<seq>.html` with a `.manifest.json`
sidecar recording source event seq, counts, quiz size, and the HTML SHA-256.
Generation is recorded as a `StudyGenerated` journal event and, unless
`--no-record`, as `explained`-level learning progress — never higher.

## Role split

- **Deterministic core (`tutrex study generate`)** owns every number: counts,
  coverage/hypotheses/severity/phase SVG charts, attack-chain flows, evidence
  gate scorecards, secret redaction, HTML escaping, and language/RTL. Target
  and journal content is always treated as untrusted data, never markup.
- **The Agent (`study-companion`)** owns the teaching: concept cards in its own
  style, illustrative examples (labelled `example`, never presented as events),
  lessons/turning points, a lab practice plan, and many quiz questions with
  checked answer keys. The narrative is validated (bounded sizes, honest
  labels, answer required per question) before rendering and can never change
  computed counts or promote a suspected finding.

## What is inside

1. Journey summary (confirmed vs unverified always separate) and provenance.
2. Agent narrative (when supplied) with per-concept honesty labels.
3. Timeline: tasks in order, recorded decisions, capped journal event log.
4. Visuals: coverage stack, hypotheses/severity bars, phase flow, chain flows.
5. Finding lessons with gate verdicts — or, on a clean hunt, what was covered,
   which hypotheses were rejected, and what remains untested.
6. Hypotheses (including rejected dead ends) and coverage gaps + lab plan.
7. Learning progress and a transparent record-quality score with gap codes —
   the file is only as strong as the journal behind it, and it says so.
8. Self-test quiz: reveal answers, self-grade honestly; progress is kept only
   in the reader's browser (`localStorage`), never sent anywhere. The
   "copy my missed questions" button exports missed items as JSON to paste
   back to the Agent — that feedback becomes next session's concepts, lab
   plan, and honest progress records (the improve-the-agent loop).
9. Application Map summary (sections/entries, sensitive entries flagged,
   unresolved questions and assumptions as explicit unknowns), recorded
   knowledge sources and glossary terms, a **priority learning queue**
   (evidence-gate gaps, high-priority coverage, open hypotheses,
   explained-only topics, record gaps — each with a lab suggestion), and an
   optional growth comparison against a previous study manifest.

Deterministic quiz items are gap-driven: a suspected finding generates a
question naming its exact missing gate items, and an open hypothesis asks
for its recorded validation plan. `tutrex study flashcards` exports the
merged quiz plus narrative concept cards as Anki TSV (front/back/tags) for
spaced repetition outside the HTML file.

## Teach-back / oral exam (`/teach-back`)

Reading builds familiarity; explaining builds skill. Teach-back turns the same
recorded material into an adaptive oral exam:

```bash
tutrex study teachback start --count 5                 # session plan JSON under .tutrex/study/
tutrex study teachback grade --session <session.json> --results <results.json>
```

`start` derives prompts from keystone findings, evidence-gate gaps, rejected
or open hypotheses, top coverage gaps, recorded decisions, narrative concepts,
and — when a confirmed finding exists — a counterexample/transfer prompt.
Each prompt carries paraphrase-tolerant `mustCover` anchors, a
`misconceptionTrap`, and `followUps`. The `teach-back` skill runs it
conversationally: one prompt at a time, anchors and traps never revealed
beforehand, follow-ups for vague answers, counterexamples for solid ones,
scaffolding instead of drilling after repeated misses.

Scoring is 0 (miss) / 1 (partial) / 2 (solid) / 3 (excellent: answer plus
example, counterexample, or transfer). The Agent enters scores via `grade`,
which validates prompt ids and ranges, totals the session, stamps the file as
graded (re-grading is refused), and records learning progress honestly:
default `explained` for scored topics; `practiced`/`independent` only when a
`demonstratedSummary` describes how the user demonstrated the explanation
unaided — the same evidence rules as `learning progress record`. Misses feed
the lab plan and `tutrex study flashcards`.

## Honesty and safety

- Nothing is reconstructed from conversation memory: the model is built from
  the coordination DB snapshot (tasks/events/decisions/findings/hypotheses/
  coverage/AppMap/learning). Missing rationale shows up as a named record gap.
- Secrets are redacted and all text is escaped; `--sanitize-for-sharing`
  additionally replaces recorded target identifiers with `example.test`.
  Treat the unsanitized file as sensitive — store it like a pentest report.
- The file references no external CSS/JS/fonts, so it works fully offline.
- Quiz answers/feedback improve the next study through honest learning records
  (`explained` maximum for delivery) and, when the format itself changes, the
  normal `/improve-skill` approval workflow — the skill is never rewritten
  silently.
