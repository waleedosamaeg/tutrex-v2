# Security, Privacy & Export

## Privacy principles

- Local-first: knowledge/glossary/preferences live in the project
  coordination store; no telemetry, no silent external transmission.
- Persistent learning history is opt-in (`tutrex output config set --persistence on`).
  While off, `output knowledge|glossary add` refuses and stores nothing.
- Inspect/delete: `output knowledge list|delete`, `output glossary list|show|delete`.
- Redact secrets (passwords, tokens, API keys, cookies, Authorization
  headers, private keys) before persistence or export. The CLI redactor
  is a safety net, not a licence to paste credentials into records.
- Do not retain full sensitive logs as "learning material" without
  justification; prefer sanitized summaries + evidence refs.

## Sources & citations (Module 13)

For sourced claims keep: title, URL/reference, publisher, publication
or update date when available, retrieval and verification dates,
supporting section, reliability note. Official-documentation /
security-advisory / CVE / standard / paper / source-code / release-note
claims stay distinct from the author's analysis. Never fabricate a
citation; say when freshness was not verified. Track durable sources
with `tutrex knowledge add|verify`.

## Export (Module 15) — honesty rules

- Markdown is the guaranteed, fully functional format
  (`tutrex report generate`, `.tutrex/reports/`).
- HTML/PDF/Mermaid: generate only with a tool that actually ran, then
  say so. If not implemented/run, do not advertise it. Mermaid diagrams
  (flowchart/architecture/knowledge) may be embedded as text in Markdown.
- Exports: UTF-8, correct RTL/LTR (see rtl-ltr-guidelines), stable
  filenames, document metadata, no broken links, no secret leakage,
  reproducible generation from recorded state.
- Audience variants (developer/security-engineer/beginner/manager/
  auditor) never change underlying facts.

## Self-improvement loop (Module 16)

After complex work you may note missing evidence, formatting problems,
or weak sections as recommendations (journal/decisions). Never silently
rewrite this bundled skill or weaken scope/security controls. Skill
changes go through the reviewed lifecycle:
`tutrex skills diff` → `skills test` → approve → `skills update` → rollback available.
