---
description: Recommend the most appropriate next action from real project state
agent: tutrex
---

Recommend the next action. Run `tutrex plan next` (and `tutrex resume` if
state looks stale). Present: current position, the recommendation, why,
hard blockers or missing prerequisites, alternatives, and outstanding work.
Use the methodology-planner skill/subagent when the choice is non-trivial.
Never recommend active testing while authorization is not granted or the
target is not in scope — say that plainly instead.
