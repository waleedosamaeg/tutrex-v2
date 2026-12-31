# Smart Glossary & Personal Knowledge

## Glossary (Module 11)

Explain an important new term where it appears: original term,
Arabic equivalent (when a safe equivalent exists), simple definition,
technical definition, practical example, related concepts, common
misunderstanding, source when available.

- Never translate/mistranslate tool names, acronyms, standard names,
  or technical identifiers (`Nmap` stays `Nmap`).
- Persist only on opt-in: `tutrex output glossary add --term <term> --definition <d> [--arabic <e>] [--technical <d>] [--example <e>] [--related <a,b>]`
- Inspect/delete: `tutrex output glossary list|show <term>|delete <term>`.

## Personal knowledge (Module 10)

Lightweight versioned records in the project store (`outputKnowledge`,
schema 1) — no graph database. Relationships are plain lists
(`relatedConcepts`: requires/related/depends-on/applied-in style links
kept as named relations, e.g. Web Authentication → Sessions, Cookies,
Tokens, Access Control).

Record fields: topic, category, related concepts, source execution ref,
learning level, status, evidence ref, note, last reviewed, timestamps.

Statuses (evidence-based, monotonic):
`read → explained → practiced → tested → demonstrated`.
`practiced`/`tested`/`demonstrated` require `--evidence <ref>`;
`demonstrated` also requires `--note` describing the demonstration.
Merely reading an explanation records at most `read`/`explained`.

```bash
tutrex output config set --persistence on
tutrex output knowledge add --topic "HTTP sessions" --status explained
tutrex output knowledge add --topic "HTTP sessions" --status practiced --evidence ".tutrex/evidence/raw/lab-session-log.txt"
tutrex output knowledge review   # read/explained topics needing practice
tutrex output knowledge delete "HTTP sessions"
```

Complements (does not replace) `tutrex learning progress record`
(explained/observed/practiced/independent) and `tutrex knowledge`
(tracked external sources with provenance). Review recommendations
never invent a proficiency level.
