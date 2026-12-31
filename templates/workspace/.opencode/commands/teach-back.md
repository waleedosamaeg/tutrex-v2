---
description: Oral-exam teach-back on this engagement — explain it back, get probed and scored
agent: tutrex
---

Run a teach-back oral exam: $ARGUMENTS

Arguments may include a language (`en`, `ar`, `ar-en-terms`, `mixed`), a level,
a task id, and/or a question count (1-12). Parse what the user gave; otherwise
use the project output config defaults (shipped default: `ar-en-terms`).

Load the `teach-back` skill. Start with
`tutrex study teachback start` (plus parsed `--lang`/`--level`/`--task`/`--count`,
and `--narrative .tutrex/study/narrative.json` if a study narrative exists),
read the session prompts, then examine one prompt at a time: never reveal
`mustCover` anchors or misconception traps beforehand, probe vague answers
with the prompt's `followUps`, escalate solid answers with a counterexample,
and scaffold (don't drill) after repeated misses. Score 0-3 per prompt
against the anchors, write results JSON, and close with
`tutrex study teachback grade --session <file> --results <file>` — honest
progress levels only (`practiced`/`independent` require the user's own
demonstrated explanation). Debrief with the misconceptions list and a lab
plan for misses; offer `tutrex study flashcards`. Learning never grants
execution permissions.
