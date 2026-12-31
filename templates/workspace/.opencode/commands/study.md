---
description: Build a taught HTML study journey of the finished engagement — agent narration + self-test quiz
agent: tutrex
---

Build the `/study` file for this engagement: $ARGUMENTS

Arguments may include a language (`en`, `ar`, `ar-en-terms`, `mixed`), a level
(`beginner|intermediate|advanced|expert`), and/or a task id. Parse what the
user gave; otherwise use the project output config defaults (shipped default:
`ar-en-terms`).

Load the `study-companion` skill (and `learning-tutor`/`knowledge-tracker` if
Learning Mode is on). Then:

1. Read ALL recorded state, starting with the bounded pack
   `tutrex study context --json` (timeline, gate verdicts, chains, coverage
   gaps, AppMap, `learningQueue`, `quizBlueprint` angles; deep-dive with
   targeted CLI reads only where the pack points). Form the full causal
   picture like a professional writeup — including when the hunt was clean
   (no confirmed findings) and which hypotheses were rejected.
2. Write the narrative JSON (concepts with honest labels and illustrative
   examples, lessons, misconceptions, lab plan from the learning queue, and
   many quiz questions with checked answers)
   to `.tutrex/study/narrative.json` per the skill schema. Never invent
   commands, results, timestamps, or rationale that are not in the records;
   label general background and examples as such.
3. Render with `tutrex study generate --narrative .tutrex/study/narrative.json`
   plus the parsed `--lang`/`--level`/`--task` (optionally `--compare <previous
   .manifest.json>` for a growth section, `--sanitize-for-sharing` only if the
   user asks for a publishable copy). Offer `tutrex study flashcards` for
   spaced repetition afterwards.
4. Report the HTML path, quiz count, confirmed-vs-unverified counts, and any
   record gaps. Delivery records at most `explained` level; quiz self-grading
   stays in the user's browser. Then offer the active-recall follow-up:
   `/teach-back` turns this study into an oral exam. Learning never grants
   execution permissions.
