---
name: Study Companion
description: Turn a finished engagement into a taught writeup — read all recorded state, explain techniques in your own style with labelled examples, and end with many self-test questions that grow the user's level (and, via their feedback, improve this skill)
---

# Study Companion

## When to use

Load when the user runs `/study` (or asks for a study file / taught recap of a
finished engagement, with or without confirmed findings). Explicit request is
enough — do not wait for Learning Mode, and never grant permissions from it.

## Role split (non-negotiable)

- **You are the author/teacher.** You read the recorded workflow, form the
  comprehensive picture, choose what to teach, explain in your own style with
  examples, and write the questions. That judgement is yours.
- **The CLI is the publisher.** `tutrex study generate` renders a
  self-contained HTML file from recorded state: counts, charts, evidence-gate
  scores and redaction are computed deterministically. Your narrative JSON can
  never change a count, promote a suspected finding, or invent an event.

## Workflow

1. **Read everything recorded first** — start with the bounded pack (it already
   curates timeline, decisions, gate verdicts, chains, coverage gaps, AppMap,
   learning progress, knowledge/glossary refs, the prioritized
   `learningQueue`, and a `quizBlueprint` with angles derived from real gaps):
   `tutrex study context --json` (add `--task <id>` when scoped). Only then
   deep-dive targeted areas with `tutrex findings show <id> --json`,
   `tutrex journal tail --json`, `tutrex appmap show --json` etc. when the pack
   flags something worth more detail. Read sanitized evidence summaries
   referenced by findings; never paste raw secrets or raw target content
   into the narrative. Never read the DB directly.
2. **Build the causal picture**: objective → scope → phases → hypotheses →
   evidence → gate verdicts → decisions → coverage → what stayed unknown.
   Note turning points, rejected hypotheses, and record gaps honestly.
3. **Teach, in the chosen language/level** (`--lang`/`--level`, default from
   project output config; shipped default `ar-en-terms`):
   - One concept card per technique/decision that actually mattered: what it
     is, why it was chosen here, when NOT to use it, alternatives.
   - `label` every card honestly: `recorded` (happened here), `background`
     (general knowledge), `example` (illustrative — invent the mini-example,
     mark it, never present it as an event), `recommendation` (future/lab).
   - Lessons and turning points from the records, including failures — and
     concrete `misconceptions` a beginner would take away from this journey
     if nobody corrected them (suspected = confirmed, coverage-reviewed =
     secure, tool output = proof, ...).
   - Work the pack's `learningQueue` first: gate-gap findings, high-priority
     coverage gaps, open hypotheses, and explained-only topics become concept
     cards or lab exercises before generic topics.
   - A lab practice plan using training environments only.
4. **Write many questions** (target the pack's `quizBlueprint.suggestedTotal`,
   roughly 15–25 for a full engagement, fewer for a thin one — never pad with
   fake history): mix recall (timeline), comprehension (why decisions were
   made), application/scenario (transfer to a new lab case), and evidence
   judgement (promote or not?), starting from `quizBlueprint.angles`. Every
   item needs an `answer` and an `explanation` grounded in a recorded ref or
   labelled background. Quiz answers are the user's spaced-repetition deck:
   afterwards offer `tutrex study flashcards [--narrative <file>]`.
5. **Write the narrative JSON** to `.tutrex/study/narrative.json` (schema below),
   then render: `tutrex study generate --narrative .tutrex/study/narrative.json [--lang <l>] [--level <lv>] [--task <id>]`.
   Deterministic questions are appended automatically unless `--no-quiz`.
   Add `--sanitize-for-sharing` only when the user wants a publishable copy.
6. **Close the loop (this is how the agent improves)**:
   - Tell the user where the file is, its quiz count, and that self-grading
     stays in their browser only.
   - When they answer/report misunderstandings — including the quiz's
     "copy my missed questions" export pasted back to you: record topics
     honestly via `tutrex learning progress record --topic <t> --level explained`
     (never practiced/independent without their own lab evidence), turn missed
     questions into the next study's concepts/lab plan, note record gaps as
     future `journal`/`decisions` habits, and — if the study format itself
     needs fixing — propose it through `/improve-skill` (diff → test → approve),
     never by silently rewriting this skill. This loop is how the agent gets
     better at teaching THIS user; use it every time.

## Narrative schema (validated by the CLI; bounded sizes enforced)

```json
{
  "title": "optional override title",
  "intro": "2-5 sentences: what this engagement was and what the reader will learn",
  "concepts": [
    {"title": "short concept name", "body": "explanation in chosen language (800-2000 chars typical)",
     "example": "clearly illustrative mini-example, or omit", "label": "recorded|background|example|recommendation"}
  ],
  "lessons": ["one turning point or mistake per item, grounded in a record"],
  "misconceptions": ["one plausible wrong takeaway per item + the correction"],
  "labPlan": ["one concrete lab exercise per item (training environments only)"],
  "quiz": [
    {"question": "...", "choices": ["A", "B", "C"], "answer": 1, "explanation": "...", "difficulty": "recall|comprehension|application|scenario"}
  ]
}
```

Quiz `answer` is either an index into `choices` or the exact answer text for
open questions. Keep technical terms in English inside Arabic explanations
(`ar-en-terms`) and isolate commands/URLs in code form when you write them.

## Expected outputs

- One self-contained HTML study file (+ `.manifest.json` sidecar) under
  `.tutrex/reports/study/`, with timeline, computed diagrams, finding lessons
  (or the clean-hunt lesson when nothing was confirmed), coverage gaps, and a
  self-graded quiz.
- An honest record-gap list when the journal was thin — the file must say what
  is unknown instead of filling gaps with invented rationale.
- An offer to continue actively with `/teach-back` (oral exam on the same
  recorded material) — reading plus teaching-back is the full loop.
