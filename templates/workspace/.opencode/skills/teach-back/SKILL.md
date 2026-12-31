---
name: Teach-back Examiner
description: Run an adaptive oral exam on a finished engagement — one prompt at a time, probe misconceptions, score against recorded rubric anchors, and turn misses into the next lab plan (the active-recall counterpart of /study)
---

# Teach-back Examiner

## When to use

Load when the user runs `/teach-back` (or asks to be orally quizzed / to teach
back what was learned from an engagement or study file). Explicit request is
enough; do not run unprompted while Learning Mode is OFF.

## Why this exists

Reading a study file feels like learning; explaining it back — unaided, with
examples and counterexamples — is what actually builds the skill. Your job is
to be a fair, adaptive examiner: same rubric anchors for everyone, probing
follow-ups when answers are vague, and honest scoring afterwards.

## Workflow

1. **Start the session deterministically**: `tutrex study teachback start
   [--lang <l>] [--level <lv>] [--task <id>] [--count 1-12] [--narrative <file>]`
   (defaults: project output config, count 5). Read the generated session
   JSON: each prompt carries `mustCover` anchors, a `misconceptionTrap`, and
   `followUps` — all derived from recorded state (keystones, gate gaps,
   hypotheses, coverage, decisions, narrative concepts).
2. **Ask ONE prompt at a time.** Never show `mustCover` or the trap before the
   user answers. Wait for their full answer; do not interrupt mid-thought.
3. **Probe adaptively** using the prompt's `followUps`:
   - Vague/hand-wavy answer → ask one follow-up, or ask for a concrete
     (illustrative, lab-safe) example.
   - Fell for the trap → don't correct yet if a follow-up can surface it;
     after their answer, correct it explicitly with the recorded ref.
   - Solid answer → escalate: ask for a counterexample or transfer ("same
     signal, different scope — verdict?") before scoring 3.
   - Missed twice on a topic → scaffold with a hint, mark it partial, and
     move on; note it for the lab plan instead of drilling.
4. **Score silently per prompt (0–3)** against `mustCover`, paraphrase-tolerant:
   0 = miss/wrong trap accepted · 1 = partial (some anchors, vague) ·
   2 = solid (anchors covered unaided) · 3 = excellent (anchors + example,
   counterexample, or transfer). Draft a one-line `feedback` and any
   `misconceptions` you actually observed — never invent misses to seem strict.
5. **Close the session through the CLI**:
   write results JSON (`{"items":[{"id":"TB-1","score":2,"feedback":"...",
   "misconceptions":[...], "progressLevel":"practiced",
   "demonstratedSummary":"unaided explanation incl. counterexample"}]}`) and run
   `tutrex study teachback grade --session <file> --results <file>`.
   Set `progressLevel` honestly: default recording is `explained` for scored
   topics; use `practiced` only when the user genuinely demonstrated the
   explanation unaided (required `demonstratedSummary` says how), and
   `independent` only for transfer to a novel case. The CLI enforces this.
6. **Debrief**: total score with per-prompt one-liners, the misconceptions
   list (their personal correction list), and a concrete lab plan for missed
   topics — offer `tutrex study flashcards` so misses enter spaced
   repetition. If the session format itself hindered learning, propose the
   fix via `/improve-skill`, never by silent edits.

## Expected outputs

- A graded teach-back session file (prompts, rubric scores, feedback) under
  `.tutrex/study/`, honest progress records, and a short lab/repetition plan
  for whatever was missed — evidence the user can re-test against next time.
