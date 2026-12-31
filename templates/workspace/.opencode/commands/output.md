---
description: Produce a report or lesson with the Output Intelligence Engine
agent: tutrex
---

Produce the output requested in: $ARGUMENTS

Load the `output-intelligence` skill. Steps:
1. Check preferences: `tutrex output config` (explicit user language/level in $ARGUMENTS outranks defaults).
2. Pick the report template: `tutrex output templates [--category general|recon|vulnerability|development|research|troubleshooting]`.
3. Ground every claim in records; label it VERIFIED/OBSERVED/INFERRED/UNVERIFIED/FAILED/NOT TESTED. Hypotheses stay hypotheses; failures stay visible.
4. For learning requests use `tutrex output learn --mode explain|teach-me|quiz-me|challenge-me|compare|deep-dive|review [--task <id>]` and end with a knowledge checkpoint. Reading is never "practiced/demonstrated".
5. For mixed Arabic/English text isolate commands, URLs, paths, and IPs (own line/code block); never put Bidi controls in code/commands/paths.
6. Before presenting a file report, run `tutrex output validate --file <report.md>` and fix or disclose critical failures. A pass does not prove accuracy.
