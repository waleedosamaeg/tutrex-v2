---
description: Run a Skill's structural and fixture tests
agent: tutrex
---

Test the skill named in $ARGUMENTS (default: all installed skills). Run
`tutrex skills validate` and `tutrex skills test`. Report pass/fail per
skill with exact failures. Tests are offline and fixture-based; they never
touch external targets. A skill with failing tests must not be promoted to
stable — improve it via /improve-skill and retest.
