---
description: Load the bounded context pack for an asset, component, or task before testing it
agent: tutrex
---

Build the context pack for the area about to be worked on. Ask for the asset
(or task) if not given, then run `tutrex findings context --asset <asset>`
(or `--task <id>`). Summarize: relevant findings and their links, chains
through them, open hypotheses, and ruled-out dead ends not to
re-investigate without new evidence. Load the `finding-correlation` skill
when links need decisions.
