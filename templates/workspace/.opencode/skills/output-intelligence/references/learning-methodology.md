# Learning Methodology

Entry points (same conversation, no restart needed):
`tutrex output learn --mode <mode> [--task <id>] [--no-record] [--json]`,
plus `/teach` / `tutrex learning explain-last` for recorded-history lessons.

## Modes

- explain — explain one concept/decision/tool/operation.
- teach-me — structured lesson from the recorded operation.
- quiz-me — questions generated from the recorded task only.
- challenge-me — practical exercise in a training/authorized environment.
- compare — recorded approach vs realistic alternatives (table).
- deep-dive — expanded evidence/sequence analysis.
- review — topics recorded at read/explained level needing practice.

## Lesson structure

What happened? · Why was it necessary? · How does it work? ·
How was it implemented? · Alternatives · Limitations · Common
mistakes · Professional insight · Knowledge checkpoint.

Ground "what/why/how implemented" in journal/task records. Anything
not recorded is labelled general background — never reconstructed
history, and never fake internal model reasoning.

## Levels

beginner / intermediate / advanced / expert (`--learning-level`).
Adapt depth and assumed vocabulary; complicated words ≠ better teaching.
Match examples to the level; keep technical terms in English.

## Honesty rules

- The Agent doing a task never counts as the user practicing.
- Progress levels are evidence-based: explained → practiced/tested/
  demonstrated require the user's own evidence (`tutrex learning progress record`,
  `tutrex output knowledge add`). Reading ≠ mastery.
- Learning Mode gates explanations; it never grants permissions and
  never marks the user proficient for Agent-performed work.
