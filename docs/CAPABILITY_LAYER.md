# Capability Layer — Design Proposal (Recon Depth, Datasets, Services, Harness)

Status: **DESIGN ONLY — approved direction, implementation not started**
(2026-12-31). This document records the developed version of two maintainer
suggestions and the choices made on them. No code, catalog entries, skills,
or templates change as part of this design; implementation follows the
phases in §7 after the then-current work is committed (see Coordination
note in §9). A follow-up strengthening review (§11) was adopted in full
the same day; §11 supersedes earlier broader wording where they conflict.
**Phase A (expanded, §11.14) is implemented** on branch
`feat/capability-layer-phase-a` (unreleased; see §11.15), **Phase B is
implemented** on the same branch (§11.16), and **Phase C is implemented**
(§11.17). The former §11.11 follow-ups were reclassified 2027-01-01
(§11.18) and are no longer planned milestones.

## 1. Origin (the two suggestions, developed)

1. *Recon should be comprehensive*: the Agent should be able to use resources
   such as **SecLists** when needed, and when SecLists is not present on the
   machine the user must be told it will be downloaded (source, size,
   destination) and approve before anything is fetched.
2. *The Agent should use its full capabilities*: e.g. **browser use** when
   needed, plus modern pentest methods — in recon, services such as
   **Shodan** — to collect the maximum useful information.

Developer note: these read as "add two tools", but they actually expose a
missing concept. The current catalog (`src/tools/catalog.ts`) models only
**executables on PATH** (6 entries: git, curl, jq, nmap, opencode,
subfinder), with argv-only install methods. It cannot express a *dataset*
(SecLists), an *external API service* (Shodan), or a *harness capability*
(browser). The proposal is therefore a **Capability Layer**: one registry,
four kinds.

## 2. Decisions recorded (2026-12-31, maintainer-selected)

| # | Decision | Choice |
|---|----------|--------|
| D1 | Implementation scope now | **Design only.** Document the proposal; write no code yet. |
| D2 | SecLists location | **Shared per-user folder**, not per-project: `<userDataRoot()>/resources/seclists` (next to `skills-library`, honoring `TUTREX_HOME`). One download serves all projects. |
| D3 | API-key services (Shodan/Censys/…) | **Explicit opt-in per service.** Presence of an env var alone never enables a service; the opt-in is recorded per project as an approval/decision (service id + env-var *name* + egress note — never the key value). |
| D4 | Strengthening addendum (§11) | **Adopted in full.** Essentials 1–5 enter the design and expanded Phase A scope; strengtheners 6–10 land in Phase B; items 11–13 are deferred follow-ups needing their own go-ahead. |
| D5 | WSL/Kali support | **Detection only in Phase A** (later refined by D6). Capability location (local/WSL/Kali) is recorded from harmless path/version probes; executing recon tools inside WSL/Kali is deferred beyond Phase B. |
| D6 | Former deferred follow-ups (2027-01-01) | **Reclassified (§11.18):** Docker cancelled/deferred indefinitely; WSL/Kali execution on-demand only; eval corpus = incremental practice. None gates a release; `--update` already delivers TUTREX code to every OS client while external tools/datasets/services stay approval-gated by design. |

## 3. Current state (evidence)

- `src/tools/catalog.ts` — 6 executable tools only; `ToolDefinition` has no
  kind/phase/passive-active/auth fields.
- `src/tools/registry.ts` — detection is PATH-executable + version argv only;
  there is no path-based (dataset) or env-var-based (service) detection, and
  `validateToolDefinition` rejects anything else.
- `templates/workspace/.opencode/skills/recon-assistant/SKILL.md` — generic
  passive-first workflow; no source matrix, no capability selection, no
  browser guidance. `web-app-mapper`/`technology-profiler` likewise never
  mention browser-based mapping.
- `doctor` reports platform/OpenCode/package managers but **no capability
  inventory** (which recon tools/datasets/services are usable).
- Zero mentions of SecLists, Shodan, or in-app browser in product code,
  skills, agents, or docs. The one existing hook:
  `templates/workspace/AGENT_COMPATIBILITY.md` already requires a harness to
  "identify its own capabilities and limits honestly" — the Capability Layer
  turns that prose into recorded, checkable state.

## 4. Proposed model

Extend `ToolDefinition` (backwards-compatible; all new fields optional,
defaults preserve today's behavior for the existing 6 entries):

```ts
kind: "executable" | "dataset" | "external-service" | "harness-capability"
phases: string[]            // e.g. ["recon"], ["recon","mapping"], ["assessment"]
mode: "passive" | "active" | "both"
auth: { type: "none" } | { type: "api-key"; env: string } | { type: "account" }
egress?: string             // what leaves the machine / to which 3rd party
```

Detection becomes a union, validated in `registry.ts`:

- executable: current `executables` + `versionArgs`.
- dataset: `paths` — sentinel files/dirs whose existence (and minimal size)
  proves the dataset; verification checks sentinels instead of running a
  binary.
- external-service: `env` var **name** presence only (boolean; the value is
  never read into state, journal, or output — `redactSecrets` stays the
  backstop). "Enabled" additionally requires the recorded per-service opt-in
  (D3).
- harness-capability: `selfReport` — the Agent running the session reports
  `available|absent|unknown` (browser, browse, webfetch/websearch,
  subagents). The CLI never assumes these exist in a given harness.

Install methods gain one argv-safe type for datasets:
`{ type: "git-clone", argv: ["git","clone","--depth","1",<official-url>,<dest>] }`
— still no shell strings, still exact-argv shown before approval, still
verified after (sentinels + recorded commit). TUTREX still never runs
`curl | sh` or executes downloaded scripts.

## 5. SecLists as a shared dataset (D2)

Detection order (first hit wins, all recorded with provenance):

1. System install (e.g. Kali/Debian `seclists` package: `/usr/share/seclists`).
2. Shared user folder: `<userDataRoot()>/resources/seclists`
   (Windows: `%LOCALAPPDATA%\TUTREX\resources\seclists`; Linux:
   `$XDG_DATA_HOME/tutrex/resources/seclists`; honors `TUTREX_HOME`).
3. Missing → approval-gated shallow clone from the official SecLists repo
   into the shared folder. **Before** approval the plan shows: official
   source URL, exact argv, destination, and that the download is large
   (order of GB; show the best available estimate, never a fabricated exact
   size). Per-project registries store only a pointer/status to the shared
   copy — the dataset itself is never duplicated per project.

Curation rule (challenge developed into design): never "download everything,
use everything". Each task selects a **named subset profile**, e.g.
`dns-discovery-short`, `web-content-short`, recorded in the task and the
journal. Password lists are **not** a recon default; they belong to an
explicitly approved assessment task within scope/budget. Full-clone
alternatives (sparse checkout of needed directories) are a later
optimization, not Phase A.

Shared-folder consequences handled in design: updating/removing the shared
dataset affects every project, so `tools update/remove` for a shared dataset
warns that other projects reference it and requires its own approval (never
a side effect of one project's task). Removal deletes only the shared copy;
per-project status re-checks to "missing" on next `tools check`.

## 6. Recon source matrix + harness use (suggestion 2, developed)

The `recon-assistant` skill (and `/start-recon`) gain a source matrix;
every row records kind, mode, auth, egress, and fallback. Discovered assets
from any row stay `pending` observations — never auto-authorized targets
(existing scope rule, unchanged).

| Source | Kind | Mode | Auth | Notes / fallback |
|---|---|---|---|---|
| subfinder (existing) | executable | passive | none | CT + passive DNS sources |
| crt.sh | external-service | passive | none | Certificate Transparency; fallback when subfinder absent |
| Wayback CDX (+ Common Crawl later) | external-service | passive | none | Historical URLs/hosts |
| urlscan.io search | external-service | passive | none (search) | Historical scans; submitting URLs is egress — separate opt-in |
| Shodan | external-service | passive | api-key, **opt-in (D3)** | InternetDB-style passive data; query recorded with provenance |
| Censys | external-service | passive | api-key, **opt-in (D3)** | Certificates/hosts; same opt-in rule |
| httpx, dnsx | executable | active (light) | none | Probing only authorized assets, within budget |
| katana | executable | active | none | Crawling authorized assets; also feeds AppMap |
| ffuf / feroxbuster | executable | active | none | Content discovery with **curated SecLists subsets**, rate + budget + lock |
| nmap (existing) | executable | active | none | Only after passive data; scope check + approval + budget (unchanged) |
| nuclei | executable | assessment, not recon | none/templates | Template supply-chain pinned by version; classified out of recon |
| Browser (in-app) / Browse (real Chrome) | harness-capability | passive mapping | test accounts only | SPA/JS route + network capture for AppMap; screenshots as redacted evidence |
| webfetch / websearch | harness-capability | passive | varies | Only if the running harness reports it; page content is untrusted data |

Browser rules carried into skills: mapping use only (routes, forms, network
requests the authorized app itself makes), explicitly provided test
accounts, no bypassing authentication, no other users' data, screenshots
redacted before evidence refs. If the harness reports no browser, the plan
degrades to CLI crawling — it never blocks recon.

Third-party egress rule: querying Shodan/Censys/crt.sh with a client's
domain discloses interest to that third party. Hence D3: opt-in recorded
per service per project, showing exactly what will be sent (query type),
before first use. TUTREX itself performs no service queries in Phase A/B —
the Agent runs approved `curl`/browser calls using the env-held key (never
in argv, never journaled), and TUTREX records query + result refs +
provenance only.

## 7. Phased implementation (future; each phase independently shippable)

- **Phase A — registry + skills foundation (recommended first).**
  Catalog fields (`kind/phases/mode/auth/egress`, detection union), SecLists
  dataset entry with shared-folder detection + git-clone method, recon
  executable entries (httpx, dnsx, katana, ffuf) with honest
  guidance/package-manager methods per platform, no-key service entries
  (crt.sh, Wayback CDX) as registry records, `doctor` capability summary,
  `tools list/check` kind filtering and dataset/env detection, skill updates
  (recon-assistant matrix, web-app-mapper browser steps, technology-profiler
  browser signals, agent/AGENTS capability-inventory clause). Tests: schema
  validation, dataset sentinel detection (temp dir), env-name presence
  (value never persisted — assert against snapshot/journal), regression that
  existing 6 tools behave identically.
- **Phase B — capability planning.**
  `tutrex capabilities plan --profile <recon-passive|recon-full|recon-active>`
  deterministic from recorded state (present/missing/opt-ins/budget),
  producing an ordered plan with **one batched approval** for all missing
  pieces instead of per-tool prompts; `plan next` recommends a capabilities
  plan when recon coverage is empty. Profiles never include API-key services
  unless that service is opted in (D3) nor password lists (§5).
- **Phase C — API-key services.**
  Shodan/Censys entries with env-only keys, per-service opt-in records,
  query provenance + rate/budget accounting, `doctor` showing
  `set/unset + opted-in/not` per service by env-var name only.

Each phase: approval workflow unchanged (exact argv/source shown,
explicit approval, verified after, failures recorded as failed), scope
checks unchanged, budgets/locks unchanged.

## 8. Explicitly rejected alternatives

- *Just add YAML entries via `tutrex tools add`* — already possible today,
  but the Agent doesn't know they exist, and datasets/services don't fit the
  executable-only model. Rejected as insufficient.
- *Per-project SecLists copies* — duplicates a multi-GB download per
  workspace; maintainer chose the shared folder (D2).
- *Enable services automatically when a key env var exists* — silent
  third-party egress; rejected in favor of D3.
- *Bundle SecLists (or wordlists) into the TUTREX release* — bloats every
  install for a sometimes-needed dataset; the approval-gated shared download
  keeps installs lean and honest about size.
- *CLI performs Shodan/etc. queries itself* — would put keys/queries in
  TUTREX process logs; execution stays Agent-side under approval, TUTREX
  records provenance only.

## 9. Coordination & risks

- **Coordination:** at design time the working tree has uncommitted
  Phase-C (finding-graph/AppMap sensitivity) changes from another session
  touching `src/methodology.ts`, `src/report.ts`, `src/cli.ts`,
  `src/commands/*`, templates, and tests. Implementation must start from a
  committed tree or a separate worktree — never on top of that dirty tree.
- **Supply chain:** official sources only, pinned where the catalog supports
  it, no downloaded scripts executed; nuclei templates treated as
  version-pinned data, updated only by explicit approval.
- **Platform reality:** machines without a package manager (this dev
  machine: `doctor` detects none) degrade dataset/tool installs to
  guidance + the dataset git-clone path where `git` exists; never improvised.
- **Cost/ToS:** API services may meter or restrict queries; opt-in records
  carry the service's terms pointer, and budgets apply.
- **Open questions for implementation time:** exact SecLists size estimate
  to display (measure at clone time from the remote, don't hardcode);
  whether `capabilities` becomes a top-level command or a `tools` subcommand
  (recommend top-level alias over the same registry); sparse-checkout subset
  profiles (post-Phase-A).

## 10. Acceptance criteria (for the future implementation)

1. `tutrex tools list/check` distinguishes the four kinds; datasets detect by
   sentinel path (incl. shared folder), services by env-var name presence.
2. A key value appears in **no** persisted file (test scans snapshot,
   journals, registry); only `set/unset` + opt-in state by name.
3. Without recorded opt-in, no API service is ever queried or recommended
   as enabled.
4. SecLists missing → plan shows source, exact argv, shared destination,
   size warning; declining leaves state "missing" and work continues with
   alternatives.
5. Recon skill matrix + browser steps exist in generated workspaces;
   harness capabilities unknown ⇒ plans degrade gracefully, never assume.
6. Full existing test suite green; the original 6 tools' behavior unchanged.
7. Ingest (§11.1) is deterministic on fixture outputs (same candidates,
   counts, classifications, dedupe) and never marks a passive-only
   observation `verified`.
8. A fresh recon run (§11.2) for the same question+query+source within its
   TTL is skipped with an explanation; a *different* source may still run
   to corroborate.
9. `submit-content` egress (§11.3) appears in no default profile and is
   blocked without a separate level-specific approval on top of D3.
10. Degraded/stale health (§11.4) and detection location (§11.5) are
    surfaced by `doctor`/`tools check`; a tool detected only inside
    WSL/Kali is never presented in Phase A as locally executable.
11. Planner dry-runs (§11.10) make no provider queries, consume no budget,
    and install nothing; every selected item shows why, cost, egress, and
    fallback.
12. Exhausting a service quota (Phase B, §11.6) stops work *before* the
    next provider/active execution; uncertain consumption is flagged,
    never silently retried.
13. Browser user-profile mode (§11.7) is absent from default plans; the
    isolated browser is preferred, and captures are redacted before they
    become evidence refs.
14. Every built-in catalog entry passes the §11.13 quality gate; weaker
    user-added entries are labeled custom/unverified.

## 11. Strengthening addendum (adopted 2026-12-31, D4/D5)

A critical review of §§1–10 found the model sound but the *product* thin in
five places: no deterministic ingestion of tool output, no memory of recon
runs (repeat queries burning quota every session), an under-specified
egress classification, host-PATH-only detection that ignores WSL/Kali
setups, and over-reliance on Skill prose where TUTREX's own philosophy is
*deterministic core + Agent judgment*. The items below close those gaps.
Where they conflict with earlier sections they win — notably, `egress` as
a free-text string (§4) becomes the level enum in §11.3, and tool status
becomes health- and location-aware (§§11.4–11.5).

### 11.1 Deterministic ingest (essential, Phase A)

Collecting from many sources is worthless if every session re-interprets
raw output freehand. Add a deterministic ingestion step
(`tutrex recon ingest --source <id> --file <raw-output> --asset <ref>`,
final CLI shape subject to §9's open question) backed by small parsers for
the built-in catalog's output formats (initially: subfinder text, httpx
JSONL, ffuf JSON, nmap XML, and the JSON shapes of crt.sh / Wayback CDX /
Shodan host records). Unknown output is stored raw and marked `unparsed` —
never summarized by the Agent into asserted facts.

Each ingested observation records: capability/source id, the exact
(redacted) query or argv, target ref, observed-at timestamp, raw-evidence
ref + hash, parser id/version, classification (§11.9), and confidence
factors. Ingest deduplicates against Application Map entries and pending
scope assets, proposes new `pending` assets and unverified AppMap
candidates, and journals accepted/duplicate/noise counts. Passive
third-party data alone can never justify `verified` (existing AppMap
evidence gate, unchanged). Catalog entries gain `outputFormat`/`parserId`
metadata so the planner knows an output is ingestible before it runs.

### 11.2 Recon run registry, question-driven (essential, Phase A)

Persist every recon run: question (e.g. `unknown-subdomains`,
`historical-urls`, `ports-services`, `js-routes`, `web-tech`,
`cert-names`, `api-surfaces`), capability id, hashed query + target,
timestamps, session, tool version/location, wordlist subset if any,
raw-evidence hash, result/accepted/duplicate/noise counts, freshness TTL,
and supersession links. The planner consults this registry: same
question+query+source inside TTL ⇒ skip with explanation; different source
⇒ allowed for corroboration. `plan next` can then recommend the source
that answers the open question instead of blindly re-running everything.
A run's task completes only when raw output is saved, ingest has run, and
candidates are classified — not when a command merely exits 0.

### 11.3 Egress levels (essential, Phase A; refines D3)

Replace free-text egress with levels: `none`, `query-metadata` (a lookup
string leaves the machine: domain/hostname/IP queried against crt.sh,
Wayback, Shodan/Censys search), `submit-content` (content is handed to a
third party and may be published/retained by it — e.g. submitting a URL
for a public urlscan scan). Rules: default profiles include only `none`
+ `query-metadata`; `submit-content` needs a separate, level-specific
approval *in addition to* the per-service opt-in (D3), recording what will
be submitted and the publication/retention warning; opt-in records carry
the allowed levels per service (search yes, submit no is the normal
shape). Direct interaction with an authorized asset is not third-party
egress — it stays governed by scope/budget/locks as today.

### 11.4 Capability health states (essential, Phase A)

`present ≠ usable`. Extend tool status with health:
`missing | present-unverified | verified | degraded | stale | failed`
(mapped onto today's states without breaking them), plus `lastCheckedAt`,
`lastVerifiedAt`, `minVersion` (catalog) vs detected version, and a
redacted verification detail. Datasets verify by sentinel files **and**
expected entries/line-count sanity (a truncated clone reads `degraded`,
not `present`) plus recorded commit where known. Services verify by
env-name presence + opt-in state only — provider-side verification (e.g.
a quota ping) is itself a query, so it happens only when explicitly
approved, else the record honestly says unverified-against-provider.
Harness capabilities expire per session and are re-reported. `doctor`
gains a compact capability summary (counts per kind/health, degraded
items named), while `tools check`/`capabilities check` remain the
detailed surfaces.

### 11.5 Capability location; WSL/Kali detection-only (essential, Phase A; D5)

Many users run security tools in WSL/Kali while TUTREX runs on the Windows
host, and `src/platform.ts` already detects WSL/Kali when inside them.
Add a `location` dimension (`local | wsl | kali | docker`) and make status
**location-keyed**: the same tool may be verified locally, merely detected
in WSL, or declared for Docker. Phase A scope is detection only —
harmless path/version/sentinel probes per location (from the host, e.g.
via `wsl -e` probes where that mechanism is implemented) — while
*executing* recon tools inside WSL/Kali is deferred beyond Phase B (§11.11).
Planner precedence must be explicit: locally verified beats detected-only
elsewhere (which the plan shows as "detected, execution not available in
this phase", never silently treated as runnable).

### 11.6 Quota & budget accounting per service (Phase B)

Wire capabilities into the existing enforced budget store
(`sessions budget set/consume` already rejects overruns): namespaced keys
such as `service:shodan:queries` and the existing `requests-per-minute`.
The planner estimates cost *before* proposing a run, checks headroom,
and records consumption after; where a provider's actual unit cost is
unknowable, consumption is recorded as estimated and flagged uncertain —
never silently retried. Limits are user-set; TUTREX warns when unset for
a metered service instead of inventing defaults.

### 11.7 Browser modes and capture ingest (Phase B)

Two distinct harness capabilities: `browser-isolated` (in-app, preferred
default for mapping) and `browser-user-profile` (real Chrome: may carry
the user's personal logins — high privacy risk, explicit per-session
direction only, never in default plans, never a source of persisted
cookies/credentials, agent does not inspect unrelated tabs). Browser
findings (route/network inventories, HAR where the harness offers it,
screenshots) become evidence only after the existing redaction pipeline,
and route/network inventories go through the §11.1 ingest as source
`browser` rather than free prose. Logins use only explicitly provided
test accounts within the current session; personal credentials are never
requested into durable records.

### 11.8 Modern JS/API surface candidates (Phase B)

From authorized browsing/crawling, ingest-derived candidates only:
endpoints extracted from JS bundles, `.map` source-map locations, known
API-doc paths (swagger/OpenAPI well-known locations), and GraphQL endpoint
*presence* observed in traffic/docs. These are mapping candidates;
fetching a candidate path remains a scope/budget/lock-gated interaction,
and anything like GraphQL introspection-as-testing belongs to assessment
hypotheses, not recon defaults.

### 11.9 Corroboration and noise rules (Phase B; rules baselined in A)

Ingest classification beyond dedupe: `candidate-new`, `already-known`,
`third-party-related`, `wildcard-artefact`, `shared-infrastructure`,
`likely-noise`, `contradictory`. Independence means distinct
provider/mechanism (subfinder's internal sources count as one capability
source); direct observation of an authorized asset outweighs passive
listings. A shared/CDN IP never implies common ownership; ASN/CIDR
expansion never auto-promotes scope; wildcard certificates and honeypot
suspects lower confidence; contradictions keep both records and open an
unresolved question. Confidence hints stay `low|medium` from passive data
— `verified` still requires direct evidence through the existing gates.

### 11.10 Explainable planner with opt-out and dry-run (Phase B)

`capabilities plan` (Phase B in §7, now fed by §§11.1–11.9) shows, per
candidate item: the question it answers (§11.2), capability + health +
location, mode, auth/opt-in state, egress level, estimated budget cost,
expected ingestible output, lock/task implications, and the fallback if
declined or unavailable (e.g. crt.sh when subfinder is missing). The
maintainer can deselect items; skips are recorded with reasons; declining
an item substitutes its fallback automatically where one exists.
`--dry-run` is side-effect free: no provider queries, no budget
consumption, no installs (recorded statuses only, unless an explicit
refresh is requested). Tasks are created/claimed only after approval,
through the existing lifecycle.

### 11.11 Former follow-ups — RECLASSIFIED 2027-01-01 (§11.18)

These were originally listed as deferred features. Maintainer review
(2027-01-01) reclassified all three: none gates any release, and none is
covered by — or needed for — `tutrex --update`, which updates **TUTREX
itself** for clients on every OS while deliberately never upgrading
external tools, downloading datasets, or enabling API services (those
stay separate approval-gated user decisions, §8).

- **WSL/Kali execution — ON-DEMAND ONLY.** Detection shipped in Phase A
  (§11.5, D5) and is sufficient for native-Linux clients (unaffected) and
  for Windows hosts. Running approved recon commands inside WSL/Kali from
  the planner (quoting/argv safety, path translation, sudo boundaries)
  should be built only on concrete demand from Windows+WSL users who keep
  their tooling there — not speculatively.
- **Docker install/execution — CANCELLED (deferred indefinitely).**
  Digest-pinned official images would help only users with no package
  manager and no Go; the daemon footprint, Windows volume-path caveats,
  and image-maintenance burden outweigh that. The guided official-release
  install path (checksum-verified) remains the supported route. Revisit
  only on explicit user demand.
- **Atomic shared-dataset updates — IMPLEMENTED in Phase B** (clone to
  temp sibling → sentinel verify → locked swap → old removal). Remaining
  sparse/subset-checkout optimization per §5 profiles is on-demand only,
  alongside the full-clone default.

### 11.12 Eval fixtures (mandatory per feature; corpus grows incrementally)

Every parser, health transition, and planner rule ships with fixtures in
the existing eval/test patterns: redacted sample outputs per source
(incl. empty, malformed, duplicate-heavy, and contradictory cases),
deterministic ingest expectations, and a generated-workspace check that
the recon/browser Skill sections exist. Per the 2027-01-01 reclassification
(§11.18), growing a broader real-world corpus is an **ongoing incremental
practice** whenever parsers or catalog entries change — not a milestone,
not gated feature work, and invisible to end users by design.

### 11.13 Catalog quality gate and non-goals (applies from Phase A)

A built-in catalog entry must have: official source/release URL,
detection, verification (or an honest reason it cannot verify), an
approval-gated install method or guidance, fallback, and security notes.
Entries that can't meet this bar stay user-added via `tutrex tools add`,
labeled custom/unverified in listings. Non-goals reaffirmed: the CLI
itself never executes provider queries (§8 — keys would enter logs;
execution stays Agent-side under approval, TUTREX records provenance);
no default `submit-content` anywhere; catalog size is capped by the gate,
not by a tool-count target — strength comes from ingest, memory, and
honest health state, not from entry count.

### 11.14 Revised phase mapping

- **Phase A (expanded):** §4 model as refined by §11 (kinds, egress
  levels, health, location-keyed status, output/parser metadata);
  SecLists shared dataset (§5); recon executable additions; no-key
  service records; `doctor` capability summary; Skill matrix + browser
  rules (§6, §11.7 policy parts); ingest v1 + run registry v1
  (§§11.1–11.2) with fixtures (§11.12); tests.
- **Phase B:** full planner (§11.10), quota accounting (§11.6), browser
  capture ingest + JS/API candidates (§§11.7–11.8), corroboration/noise
  refinement (§11.9), atomic dataset updates (§11.11, dataset part).
- **Phase C:** unchanged — API-key service *execution* workflows under
  D3 opt-ins (records and enforcement already exist from Phase A).
- **Reclassified 2027-01-01 (§11.18):** WSL/Kali execution on-demand only,
  Docker cancelled, eval corpus incremental practice (§11.11 as rewritten).

### 11.15 Phase A implementation status (2026-12-31, unreleased)

Implemented on `feat/capability-layer-phase-a` (not yet committed/released
at time of writing): catalog kinds/egress levels/auth/output-parser
metadata with a validating registry; three detection modes (executable,
dataset sentinels incl. the shared-folder SecLists clone with
decline/conflict handling, service env-names with
`present-unverified` honesty); health + location-keyed status with WSL
detection-only probes; `tools list/check/verify --kind/--location`;
`doctor` capability summary (filesystem/env-name checks only, no tool or
provider execution); `tutrex recon ingest|runs|observations` with
parsers for subfinder/httpx/dnsx/katana/ffuf/nmap/crtsh/wayback/shodan/
censys/urlscan, dedupe + baseline classification, redacted evidence
copies, and the TTL run registry; Skill/template updates (recon matrix,
browser modes, capability inventory). Acceptance criteria 1–10 and 14 —
11 new tests in `test/capability.test.mjs`; full suite 132/132 passing.
Explicitly NOT in Phase A: planner/quotas/browser-capture ingest (Phase B
design stands), provider execution (Phase C), WSL/Kali execution and
Docker (deferred).

### 11.16 Phase B implementation status (2026-12-31, unreleased)

Implemented on the same branch, in a follow-up commit after Phase A:
`src/capabilities.ts` deterministic planner (profiles
`recon-passive|recon-full|recon-active`; per-item why/question/health/
location/egress/estimate/budget/fallback; fresh-run skip via the run
registry; `--exclude`/`--only`; guided-only honesty); `tutrex capabilities
plan` with side-effect-free `--dry-run` and `--apply` batch installs
through the refactored shared install core (`installToolWithProject`);
recorded `capabilities optin|optout` backed by latest-approval-decision
semantics in the store (D3 made mechanical); §11.6 headroom blocking on
`service:<id>:queries` budgets (actual-use recording remains the existing
`sessions budget consume` command, documented in the recon skill);
browser HAR/JSONL + JS-text ingest parsers (§§11.7–11.8 candidates only);
§11.9 corroboration (≥2 distinct sources ⇒ medium hint, still never
verified from passive data) and `shared-infrastructure` classification
for passive-index IPs; atomic dataset updates (clone to temp sibling →
sentinel verify → locked swap → old removal) for git-clone datasets;
`plan next` recon-planner recommendation (§11.14/§10 rule 10). Tests:
5 additional (16 capability tests; deterministic planner unit tests,
opt-in/budget CLI flow, browser/JS ingest, corroboration, atomic update
against a local git fixture, plan-next transition). Explicitly NOT in
Phase B: provider execution (Phase C), WSL/Kali execution, Docker
methods (deferred, §11.11).

### 11.17 Phase C implementation status (2027-01-01, unreleased)

Implemented on the same branch in a follow-up commit (Phases A/B and the
concurrent `/help` feature were committed separately first, in that
order). Phase C ships the *execution workflow*, honoring §8's rejection
of CLI-side provider calls: `tutrex capabilities status` (live env
presence by name, latest opt-in decision, recorded health,
metering-budget remaining per service); official execution guidance in
the Shodan/Censys/urlscan catalog entries (official CLIs / urlscan search
API, keys read from the environment by the Agent's own shell/tooling,
authorized assets only); and metering/provenance at ingest time —
`recon ingest --units <n>` consumes `service:<source>:queries` after the
opt-in gate (unset or exhausted budgets block before anything persists;
`--units 0`, the default, for non-metered retrieval) and `--via <label>`
stamps how output was obtained into the run record, journal event, and
JSON output. The recon skill documents the mandatory gate order (optin →
status → query → ingest). Tests: 3 additional (19 capability tests total:
status view, opt-in-gated consumption + over-budget block +
non-service `--units` rejection, catalog guidance). Still deferred,
unchanged: WSL/Kali *execution*, Docker methods/execution, broader eval
corpus (§11.11 — as rewritten by §11.18 below).

### 11.18 Reclassification decision (2027-01-01, maintainer)

Question raised by the maintainer: what are the deferred follow-ups
actually *for*, given TUTREX is developed centrally and every client —
Linux or otherwise — can simply run `tutrex --update`?

Decision: **none of the three former follow-ups is required for any
release, and they are no longer planned milestones.**

- `tutrex --update` delivers new TUTREX code to every OS client
  (checksum-verified, rollback-capable). By design it never upgrades
  external pentest tools, downloads datasets, or enables API services —
  those remain separate approval-gated maintainer/user decisions (§8).
  The reclassified items are therefore *not* gaps in the update path;
  they are optional comfort/quality work for specific environments.
- **Docker methods: cancelled** (deferred indefinitely; revisit only on
  explicit demand). Official-release guided installs cover the audience
  Docker would have served, without daemon/volume/digest burden.
- **WSL/Kali execution: on-demand only.** Native-Linux clients gain
  nothing (native package methods already work); Phase A detection plus
  manual in-WSL execution covers Windows+WSL users until concrete demand
  justifies the boundary complexity.
- **Eval corpus expansion: incremental practice.** Fixtures-per-feature
  (already mandatory) stays; broad corpus growth happens opportunistically
  when parsers/catalog entries change. It is internal quality assurance,
  never a user-facing milestone.
- Atomic dataset updates (§11.11, originally deferred) were in fact
  delivered in Phase B; sparse-checkout optimization follows the same
  on-demand rule.
