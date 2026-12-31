# CLI Reference

Global conventions:

- `tutrex --help`, `tutrex --version` (also `-h`, `-v`, and `version`).
- Most read commands accept `--json` for machine-readable output.
- Exit codes: `0` ok · `1` error · `2` usage · `3` scope denied ·
  `4` conflict · `5` approval required/declined.
- Commands that need a workspace (`status`, tasks, findings, …) fail with
  guidance when run outside a TUTREX project (no `.tutrex/manifest.json`
  found upward).
- Approval-gated commands accept `--approve` (otherwise they prompt;
  piped `yes` works, EOF means decline).

## Core

| Command | Description |
| --- | --- |
| `tutrex init [name] [--dir <path>] [--objective <text>] [--learning\|--no-learning] [--yes] [--force]` | Create or safely update a workspace. Interactive when attached to a TTY without `--yes`; never starts scans or installs tools. Path-like names use the basename as display name; paths with spaces/Unicode are supported. |
| `tutrex doctor [--json]` | Platform, shell (incl. PowerShell script-policy), Node runtimes, OpenCode detection, package managers, workspace, installation record, and readiness checks. |
| `tutrex status [--json]` | Export snapshot/journals/status and show verified state. |
| `tutrex checkpoint [--note <text>]` | Durable checkpoint: snapshot + journal exports + timestamped SQLite backup under `.tutrex/checkpoints/`. |
| `tutrex resume [--json]` | Context-recovery bundle (scope, unfinished tasks, sessions, locks, conflicts, recent events, next action). |
| `tutrex help [--all] [<command>\|<phase>] [--json]` | Contextual help inside a workspace: current phase/authorization/stopped/learning/tasks, the plan-next recommendation, and bundled + custom (`.opencode/commands/`) slash commands classified as available now / blocked with reason / earlier / later. Outside a workspace it falls back to static `tutrex --help` output. `/help <command>` explains one command; `/help <phase>` lists a phase; `--all` shows the full catalogue. Presence in the list never grants authorization. |
| `tutrex version [--verbose]` | Version, runtime, bundled pin, install state. |

## Project intelligence

| Command | Description |
| --- | --- |
| `tutrex plan next [--json]` | Deterministic next-best-action from recorded state (blockers → authorization → conflicts → hypotheses → findings → coverage). |
| `tutrex plan show [--json]` | Methodology document + next actions. |
| `tutrex plan set-phase <phase>` | Set methodology phase (journaled). |
| `tutrex journal append --type <T> --summary <text> [--task <id>] [--session <id>] [--tool <name>] [--target <ref>] [--approval <ref>] [--status <s>] [--artifact <ref>] [--error <text>]` | Append a redacted, hash-chained event. |
| `tutrex journal tail [--limit <n>] [--json]` | Recent events. |
| `tutrex decisions append --title <t> --rationale <r>` / `decisions list [--json]` | Record/replay decisions with rationale. |
| `tutrex state show [--json]` | Snapshot summary (counts, phase, checksum, last checkpoint). |

## Scope & authorization

| Command | Description |
| --- | --- |
| `tutrex scope validate [--json]` | Validate `.tutrex/scope.yaml` (exit 1 on problems). |
| `tutrex scope show [--json]` | Print scope. |
| `tutrex scope check <target>` | Exit 0 authorized / 3 denied, with reason. Rules: exact domain, `*.domain` proper subdomains only, URL origin host, exact IP, CIDR (v4/v6). Excluded wins; authorization must be `granted`. |
| `tutrex scope set-authorization --status granted\|pending\|revoked [--declaration <text>] [--authorized-by <who>] [--reference <ref>]` | Update authorization (backed up, journaled; pending work must revalidate). |
| `tutrex scope add\|remove <authorized\|excluded\|pending> <target> [--type exact\|subdomains\|ip\|cidr] [--note <text>]` | Manage rules (journaled). |

## Tasks & multi-session coordination

| Command | Description |
| --- | --- |
| `tutrex tasks create --id <id> --objective <text> [--phase <p>] [--asset <a,b>] [--depends-on <id,...>] [--prerequisite <p>] [--completion-criteria <text>] [--expected-output <o>] [--resource <r>] [--conflict-class none\|exclusive\|asset] [--session <id>]` | Create a task. |
| `tutrex tasks list [--status <s>] [--json]` / `tasks show <id>` | Inspect tasks. |
| `tutrex tasks claim <id> --session <id>` (alias `start`) | Claim exclusively; dependencies must be completed; exclusive-asset conflicts are detected and persisted. |
| `tutrex tasks complete\|fail\|block\|cancel\|mark-uncertain <id> [--session <id>] [--note <text>] [--artifact <ref>]` | Transition (owner-checked). |
| `tutrex tasks handoff <id> --from <s> --to <s>` | Atomic ownership transfer. |
| `tutrex sessions register [--session-id <id>] [--title <t>] [--agent <a>] [--role <r>] [--asset <a,b>]` | Register (idempotent; resumes identity on restart). |
| `tutrex sessions heartbeat <id> [--status <s>] [--task <id>]` | Heartbeat + status (`initializing idle planning active waiting approval_required blocked completing completed failed interrupted needs_reconciliation`). |
| `tutrex sessions list [--json]` / `inspect <id>` / `status [--json]` / `tasks [--json]` | Coordination views. |
| `tutrex sessions sync [--session <id>]` | Refresh snapshot + journal exports (all sessions read the same DB). |
| `tutrex sessions conflicts [--status open] [--resolve <id> --resolution <text>] [--json]` | List/resolve persisted conflicts. |
| `tutrex sessions locks list\|acquire <resource> --session <id> [--mode shared\|exclusive] [--task <id>] [--execution] [--lease-minutes <n>]` | Lease management. Shared×shared coexist; exclusive blocks. |
| `tutrex sessions locks renew\|release <resource> --session <id>` | Owner-only renew/release. |
| `tutrex sessions locks reconcile <resource> --session <id> --note <verification>` | Reconcile an expired execution lock; owning task → `uncertain`. |
| `tutrex sessions budget set <key> <limit>` / `consume <key> <amount>` / `list [--json]` | Project-wide transactional budgets. |
| `tutrex sessions stop [--reason <text>] [--clear]` | Project-wide stop control. |
| `tutrex sessions sweep [--ttl-minutes <n>]` | Mark silent sessions `needs_reconciliation` (never auto-frees work). |

## Tools (approval-gated)

| Command | Description |
| --- | --- |
| `tutrex tools list [--kind executable\|dataset\|external-service\|harness-capability] [--json]` | Catalog + project definitions with recorded status (kind/mode/egress/health per location). |
| `tutrex tools check [id] [--kind <kind>] [--location local\|wsl\|kali\|docker] [--json]` | Detect + verify capabilities per location; persists health-keyed status. Services check env-var *names* only (values never recorded, provider never contacted); datasets verify by sentinel files; harness capabilities report unknown until the Agent self-reports. |
| `tutrex recon ingest --source <id> --file <path> --query <q> [--asset <ref>] [--question <q>] [--ttl-days <n>] [--force] [--json]` | Deterministically parse raw tool output (subfinder/httpx/dnsx/katana/ffuf/nmap/crtsh/wayback/shodan/censys/urlscan), dedupe + classify candidates, copy a redacted evidence file, and record the run (question-keyed TTL skips fresh repeats unless `--force`). Executes nothing. |
| `tutrex recon runs [--question <q>] [--source <id>] [--json]` · `tutrex recon observations [--class <c>] [--source <id>] [--json]` | Run registry and ingested observations (newest first / stored classifications). Browser captures (`--source browser`, HAR/JSONL) and JS text (`--source js`, quoted paths/URLs) ingest as `js-routes`. |
| `tutrex capabilities plan [--profile recon-passive\|recon-full\|recon-active] [--asset <ref>] [--exclude <id>] [--only <id>] [--dry-run] [--apply --approve] [--json]` | Deterministic, explainable plan from recorded health/locations/opt-ins/budgets/fresh runs: per item why, question, egress, estimate, fallback substitution, install/ingest commands. Dry-run (or plain plan) queries/installs/consumes nothing; `--apply` batch-installs missing executable/dataset items after one confirmation via the shared install core. |
| `tutrex capabilities optin <service> [--approve]` · `optout <service>` | Record (or withdraw) the per-project per-service opt-in as the latest approval decision. Shows auth env-var *name*, egress level, and metering budget key first; values are never accepted or stored. |
| `tutrex capabilities status [--json]` | Per-service live env presence (names/set-unset only), recorded opt-in decision, recorded health, and metering-budget remaining; dataset and harness-capability states. |
| `tutrex recon ingest` metering (Phase C) | `--units <n>` on an external-service ingest consumes `service:<source>:queries` (opt-in-gated; unset/exhausted budgets block before persist) and `--via <label>` records how output was obtained (curl/shodan-cli/browser/…), in the run record, journal, and JSON output. `--units 0` (default) for non-metered retrieval. TUTREX itself never calls providers. |
| `tutrex tools install <id> [--method <id>] [--approve] [--sudo]` | Shows exact plan; executes argv without a shell only after approval; verifies after. Guidance-only methods execute nothing. |
| `tutrex tools update <id> [--approve] [--force]` | Refuses non-TUTREX-installed tools unless `--force`. |
| `tutrex tools remove <id> [--approve] [--force]` | Refuses non-TUTREX-installed tools unless `--force` + approval. |
| `tutrex tools verify <id> [--json]` | Existence → version → harmless verification command. |
| `tutrex tools add <definition.yaml> [--force]` | Validate and register a custom tool definition (argv arrays only). |

## Skills

| Command | Description |
| --- | --- |
| `tutrex skills list [--global\|--project] [--json]` | Project installs and/or shared library. |
| `tutrex skills search <query> [--json]` | Search the shared library. |
| `tutrex skills create <id> [--name <n>] [--description <d>] [--category <c>] [--install]` | Scaffold a draft skill in the shared library. |
| `tutrex skills import <dir> [--id <id>] [--force]` | Validate + import an external skill directory (blocked on validation errors unless `--force`). |
| `tutrex skills add <id> [--from <dir>] [--force]` | Install a copy into this project (user-owned collisions refuse without `--force`). |
| `tutrex skills validate [id\|dir] [--json]` | Structure, frontmatter, dangerous-pattern, and context-size checks. |
| `tutrex skills test [id\|dir] [--json]` | Structural checks + `fixtures.json` expectations. |
| `tutrex skills diff <id> --from <dir> [--json]` | Reviewable change summary for improvement proposals. |
| `tutrex skills update <id> [--from <dir>] [--change <note>] [--stable] [--force]` | Test-gated activation; previous version preserved. |
| `tutrex skills rollback <id> [--to <version>]` | Restore a preserved version. |

`--global`: shared library only. Default `list` shows project installs (plus
library availability) inside a workspace, library-only outside one.

## Application intelligence, findings, learning, reporting

| Command | Description |
| --- | --- |
| `tutrex appmap show [--json]` | Application Map document. |
| `tutrex appmap update --file <patch.json\|->` | Merge sections (validated keys). |
| `tutrex appmap add --section <s> --name <n> [--verified] [--evidence <refs>] [--note <t>] [--id <entry-id>] [--component <name>] [--component-id <id>] [--sensitivity critical\|high\|normal]` | Add an item; `--verified` requires at least one `--evidence` ref (rejected without). Stable ids + component links + sensitivity let finding chains mark ★ sensitive paths (dataCategories are sensitive by default). |
| `tutrex hypotheses create --id <id> --description <d> [--component <c>] [--property <p>] [--rationale <r>] [--confidence 0..1] [--impact 1..5] [--likelihood 1..5] [--cost 1..5] [--validation <text>] [--completion-criteria <text>] [--evidence <refs>] [--precondition <p>] [--approval <a>]` | Create a scored hypothesis. |
| `tutrex hypotheses list [--status <s>] [--json]` | Priority-ordered list. |
| `tutrex hypotheses update <id> --status <s> [--evidence <refs>] [--contradicting <refs>] [--assessment <text>] [--confidence <0..1>]` | `confirmed` requires evidence. |
| `tutrex findings create --id <id> --title <t> --asset <a> [--description <d>] [--component <c>] [--impact <i>] [--severity info\|low\|medium\|high\|critical] [--severity-rationale <r>] [--confidence 0..1] [--status suspected] [--evidence <refs>] [--reproduction <step>] [--remediation <r>] [--root-cause <r>] [--mitigations <m>] [--hypothesis <id>] [--kind vulnerability\|weakness\|misconfiguration\|information-disclosure\|hardening\|observation] [--component-id <appmap-id>] [--tag <t>] [--cwe <CWE-x>] [--owasp <ref>] [--endpoint <path>] [--parameter <p>] [--role <observed-as>] [--precondition <capability>] [--grants <capability>] [--link F-001:enables[:confirmed]] [--requires F-001] [--link-rationale <r>]` | Create a finding (starts suspected by default). Prints deterministic link suggestions (recorded as `suggested`, never auto-confirmed) and flags unmatched preconditions. Capabilities normalize aliases (incl. Arabic) to a canonical vocabulary. |
| `tutrex findings list [--status <s>] [--json]` / `show <id>` | Inspect. `show` (text) adds inbound/outbound links, chains through the finding, motifs, and keystone score. |
| `tutrex findings update <id> [--status <s>] [--severity <s>] [--evidence <refs>] [--reproduction <step>] [--retest-status <s>] [--tag <t>] [--precondition <c>] [--grants <c>] [--cwe <id>] [--owasp <ref>] [--endpoint <path>] [--parameter <p>] [--role <r>] [--kind <k>] [--hypothesis <id>]` | Promotion to `validated`/`confirmed` always requires the evidence gate (there is no bypass flag; `--skip-gate` is rejected). Prints pending suggestions/chains for the finding. |
| `tutrex findings validate <id> [--promote] [--json]` | Evidence gate + report-quality scorecard; `--promote` marks `validated` only on pass; exits 1 on fail. |
| `tutrex findings link <from> --to <to> [--type enables\|same-root-cause\|duplicate-of\|amplifies-impact\|mitigates\|related-to] [--status suggested\|confirmed] [--confidence 0..1] [--rationale <r>] [--evidence <refs>] [--id <link-id>]` | Record a graph edge between two findings. `confirmed` requires a rationale; symmetric types are stored once with an ordered pair. Default status is `suggested`. |
| `tutrex findings links [--finding <id>] [--status suggested\|confirmed\|rejected] [--json]` / `--accept <id> [--rationale <r>]` / `--reject <id> [--note <n>]` / `--remove <id>` | List/decide graph edges. Accept confirms (rationale required); reject keeps the negative record; remove relies on the journal event as audit. |
| `tutrex findings suggest [--json]` | Regenerate deterministic suggestions for all findings (precondition↔grant match, same root cause, duplicate title+asset, same CWE+asset, shared hypothesis, shared tag+component, same endpoint). New ones are persisted as `suggested`. |
| `tutrex findings related <id> [--json]` | Inbound/outbound links, chains through this finding, motifs, keystone score. |
| `tutrex findings chains [--from anonymous\|authenticated] [--status confirmed\|candidate] [--json]` | Derived attack chains (confidence = product of node/hop confidences; combined severity is a candidate only), keystones, precondition gaps, enables cycles, root-cause clusters, and known motifs (idor-enablement, ssrf-internal-access, weak-session-enablement, xss-token-theft). A chain is `confirmed` only when every node is validated/confirmed and every hop is confirmed. |
| `tutrex findings chains --format dot\|mermaid [--out <path>]` | Export the live finding graph as Graphviz DOT or a Mermaid flowchart (dashed = suggested links; ★ sensitive nodes highlighted). Reports embed the same Mermaid diagram for the top chains automatically. |
| `tutrex findings chain list [--json]` / `show <id>` / `pin --id <CH> --path F-001,F-002[...] [--title <t>] [--assessment <a>] [--suggest-links]` | Pin reviewed chains as durable assessments (live status recomputed on read). Pinning refuses missing hops unless `--suggest-links` records them as suggested. |
| `tutrex findings context [--asset <a>] [--component <c>] [--task <id>] [--json]` | Bounded context pack for an asset/component/task: matching findings, their links (pending suggestions flagged), chains through them, keystones, open hypotheses, and ruled-out findings. |
| `tutrex coverage list [--json]` | OWASP-seeded coverage matrix. |
| `tutrex coverage set <domain-id> --status <s> [--reason <r>] [--evidence <refs>] [--finding <id>] [--remaining-work <w>]` | Statuses: not-reviewed, planned, in-progress, partially-reviewed, reviewed, not-applicable (reason required), unable-to-assess. |
| `tutrex knowledge list [--json]` | Sources with provenance/freshness. |
| `tutrex knowledge add --id <id> --title <t> --publisher <p> --url <u> [--topic <t>] [--trust <class>] [--version <v>] [--license <l>] [--skill <ids>] [--published <date>]` | Register a source (trust: official-standard, official-documentation, recognized-research, training-provider, user-provided, unverified-external). |
| `tutrex knowledge verify <id> [--note <t>]` | Stamp last-verified/reviewed. |
| `tutrex learning show [--session <id>] [--task <id>] [--json]` | Effective mode (task > session > project; default OFF). |
| `tutrex learning set --scope project\|session\|task --on\|--off [<id>]` | Toggle at a scope. |
| `tutrex learning explain-last [--task <id>] [--no-record] [--json]` (alias `teach`) | Explain from journal records; records `explained` progress unless `--no-record`. |
| `tutrex learning progress list [--json]` / `record --topic <t> --level explained\|observed\|practiced\|independent [--evidence <ref>] [--note <t>]` | Honest levels; practiced/independent require evidence. |
| `tutrex report generate --type technical\|executive\|remediation\|retest\|progress [--out <path>] [--json]` | Writes redacted report under `.tutrex/reports/` (or `--out`). |
| `tutrex study generate [--lang ar-en-terms\|ar\|en\|mixed] [--level beginner\|intermediate\|advanced\|expert] [--task <id>] [--narrative <file.json>] [--compare <manifest.json>] [--out <path>] [--no-quiz] [--sanitize-for-sharing] [--no-record] [--json]` | Single-file educational HTML journey from recorded state (timeline, computed diagrams, finding lessons or clean-hunt section, AppMap/references, priority learning queue, optional growth comparison, self-graded quiz with missed-export) + `.manifest.json` sidecar under `.tutrex/reports/study/`. Default language/level from output config (shipped default `ar-en-terms`). See `docs/STUDY.md`. |
| `tutrex study context [--lang ...] [--level ...] [--task <id>] [--json]` | Bounded Agent pack: timeline/decisions/events, findings with gate verdicts, chains/keystones, coverage gaps, AppMap summary, learning queue, quiz blueprint angles. Start `/study` here. |
| `tutrex study flashcards [--narrative <file.json>] [--task <id>] [--out <path>] [--json]` | Anki TSV (front/back/tags) from merged quiz + narrative concept teach-back cards, under `.tutrex/reports/study/`. |
| `tutrex study teachback start [--lang ...] [--level ...] [--task <id>] [--count 1-12] [--narrative <file.json>] [--out <path>] [--json]` | Oral-exam session plan JSON under `.tutrex/study/`: prompts anchored to keystones/gaps/hypotheses/decisions/concepts with `mustCover`, `misconceptionTrap`, `followUps`. |
| `tutrex study teachback grade --session <file.json> --results <results.json> [--no-record] [--json]` | Validate 0..3 scores, total + stamp the session (re-grade refused), record honest progress (`practiced`/`independent` require `demonstratedSummary`). |

## Output Intelligence Engine

Bundled `output-intelligence` skill + deterministic core (`docs/OUTPUT_INTELLIGENCE.md`, Arabic guide `docs/OUTPUT_INTELLIGENCE_AR.md`).

| Command | Description |
| --- | --- |
| `tutrex output config [--json]` / `output config set [--preset balanced\|concise\|deep-dive\|learn\|executive\|raw] [--language ar-en-terms\|ar\|en\|mixed] [--learning-level beginner\|intermediate\|advanced\|expert] [--learning-mode explain\|teach-me\|quiz-me\|challenge-me\|compare\|deep-dive\|review] [--detail concise\|adaptive\|deep-dive\|raw] [--audience developer\|security-engineer\|beginner\|manager\|auditor\|general] [--evidence on\|off] [--rtl on\|off] [--citations on\|off] [--tables when-useful\|always\|never] [--diagrams when-useful\|always\|never] [--persistence on\|off] [--reset]` | Show/update output preferences (stored in project; persistence of learning history is opt-in/default off; redaction cannot be disabled). |
| `tutrex output templates [--category general\|recon\|vulnerability\|development\|research\|troubleshooting] [--json]` | Adaptive report templates, evidence labels, decision fields, failure categories, learning modes/levels, audiences, presets. |
| `tutrex output validate --file <report.md\|-> [--json]` | Deterministic gates only (secrets, VERIFIED-without-evidence, hidden failures, Bidi-in-code); accuracy/depth reported unavailable. Exits 1 on critical failure. |
| `tutrex output learn [--mode explain\|teach-me\|quiz-me\|challenge-me\|compare\|deep-dive\|review] [--task <id>] [--no-record] [--json]` | Learning skeleton built strictly from recorded task/journal data; records `explained` progress unless `--no-record`/`review`. |
| `tutrex output knowledge list\|review [--json]` / `add --topic <t> [--category c] [--status read\|explained\|practiced\|tested\|demonstrated] [--evidence <ref>] [--note <n>] [--related <a,b>] [--source <ref>] [--level <level>] [--reviewed-at <date>]` / `delete <topic>` | Opt-in personal knowledge records; practiced+ requires evidence, demonstrated also a note; no downgrades. Refused (exit 5) while persistence is off. |
| `tutrex output glossary list [--json]` / `show <term>` / `add --term <term> --definition <d> [--arabic <e>] [--technical <d>] [--example <e>] [--related <a,b>] [--misunderstanding <m>] [--source <ref>]` / `delete <term>` | Opt-in smart glossary; original English terms preserved verbatim. |

## Product installation

| Command | Description |
| --- | --- |
| `tutrex --update [--check] [--approve] [--repo <owner/repo>] [--json]` (alias `-u`; bare `tutrex update` is equivalent) | Self-update a per-user installation to the latest GitHub release for this platform: prints current/latest/release-notes details, requires approval unless `--approve`/`--yes`, downloads the platform archive + `SHA256SUMS`, verifies SHA-256, smoke-tests the bundled runtime, installs atomically, and preserves the previous version (`tutrex update --rollback`). `--check`/`--check-only` only reports. Repo defaults: `--repo` > `TUTREX_REPO` > package.json `repository`. Mismatched/unverified downloads are refused untouched. Clients on v1.0.0 (predating `--update`) upgrade once by installing a release archive; self-update works from v1.1.0 onward. |
| `tutrex update check [--repo <owner/repo>] [--json]` | Query the latest GitHub release (network only when invoked); same repo defaults as `--update`. |

Startup update notice: when a normal command starts (e.g. `init`, `status`), a per-user installation silently checks for a newer release at most once every 24 hours (cache: `update-check.json` in the TUTREX user-data dir; 2.5s timeout; failures negatively cached). If a newer release is known it prints one line to **stderr** — stdout, including `--json`, is never modified — and the requested command always proceeds unchanged. Offline it is completely silent. Opt out with `TUTREX_NO_UPDATE_CHECK=1` or `--no-update-check`. `tutrex doctor` shows the cached state (`update-check` line); explicit `tutrex --update` refreshes the cache.
| `tutrex update apply --from-file <archive> [--checksums <SHA256SUMS>] [--approve]` | Verify SHA-256 (refuses unverified by default), stage, smoke-test, activate; previous kept. |
| `tutrex update --rollback` | Reactivate the previous version. |
| `tutrex install info [--json]` | Per-user installation record. |
| `tutrex self-install --source <staged-dir> [--modify-path --approve]` | Used by archive installers; PATH change only with `--modify-path --approve`. |
| `tutrex uninstall --approve` | Removes only the TUTREX install root (marker-checked). |

## Other

| Command | Description |
| --- | --- |
| `tutrex opencode check [--json]` | Detect OpenCode presence/version (TUTREX works without it). |
| `tutrex opencode install-guide` | Print the official, approval-gated install path. |
| `tutrex eval run [--json] [--out <file>]` | Offline agent-quality benchmarks (scope, planning, finding gate, hypotheses, learning defaults, event chain, template skills). Exits 1 on any failure. |
