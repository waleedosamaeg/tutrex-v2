# Multilingual Presentation — Arabic/English & RTL/LTR

Default: Arabic explanations with original English technical terms
preserved (`--language ar-en-terms`); also `ar`, `en`, `mixed`.
An explicit user request in the current conversation outranks defaults.

## Rules

A. Short English technical terms inline, isolated:
   استخدم الأداة `Nmap` لتنفيذ عملية الفحص.
B. Long English phrases on their own line:

   Service Enumeration

C. Full English sentences in separate paragraphs/blocks.
D. Commands never embedded in mixed Arabic sentences — own line/code block:

   ```bash
   npm run build
   ```

E. URLs, file paths, IPs, versions in code formatting or isolated lines:

   ```text
   src/core/skill-manager.ts
   ```

F. Tables: simple cells; English identifiers and Arabic explanations
   separated (e.g. two columns) instead of mixed prose in one cell.
G. Bidi isolation (U+2066 LRI, U+2067 RLI, U+2068 FSI, U+2069 PDI) only
   in presentation prose where the renderer supports it. NEVER inside
   commands, code, file paths, URLs, raw logs, or copyable evidence.
   Do not assume terminals/Markdown renderers support them consistently.
H. HTML-capable output may use `<bdi dir="ltr">Nmap</bdi>` and a correct
   document `dir`; never depend on HTML where it is not rendered.
I. Fallback: prefer structural separation (own line, code block) over
   directionality tricks. Never alter technical content for looks.

## Deterministic check

`tutrex output validate --file <report.md>` flags secret-like material,
VERIFIED claims without evidence labelling, hidden failures, Bidi
controls inside code blocks, and (as warnings) commands embedded
unformatted in Arabic prose. It cannot judge rendering in a specific
terminal/renderer — verify visually there and document limitations.

## Fixtures

`tests/rtl-ltr-fixtures.json` lists the 12 required scenarios
(Arabic-only … long identifiers). Examples in `examples/` demonstrate
the expected presentation; the test suite validates fixture coverage.
