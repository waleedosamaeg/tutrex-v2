---
description: Explain where you are and which commands you can use now, later, or not yet
agent: tutrex
---

Show contextual help from durable state — not from memory. Run
`tutrex help $ARGUMENTS` (`tutrex help --json` if a structured view is
needed) and present its output faithfully in the user's language and
output style: where the project is (phase, authorization, stopped,
learning mode, open tasks/conflicts), the recommended next action, the
commands available now, the ones blocked right now **with their reasons
verbatim**, and the ones reserved for later phases. Variations the user
may pass as arguments: a command (`/help start-recon`), a phase
(`/help recon`), or `--all` for the full catalogue.

Rules: never invent, rename, or omit commands based on memory — only
commands in the `tutrex help` output may be presented (custom commands
from `.opencode/commands/` appear there automatically). A command listed
as available is never authorization by itself: active work still
rechecks scope. If the workspace cannot be opened, say so plainly and
point to `tutrex resume` / `tutrex init` instead of guessing.
User focus for this session: $ARGUMENTS
