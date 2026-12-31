---
name: Recon Assistant
description: Organize approved reconnaissance — structure observations, classify assets and confidence, and keep passive before active
---

# Recon Assistant

## When to use

Load this skill for reconnaissance work (`/start-recon`): gathering and
organizing information about *authorized* assets, structuring raw tool
output into observations, and classifying what is confirmed vs inferred.

## Preconditions

- Scope-manager verdicts recorded for every asset you will touch.
- Existing observations reviewed first (`tutrex appmap show`,
  `tutrex findings list`, journal tail) — never duplicate finished work.
- Capability state checked, not assumed (`tutrex tools list`,
  `tutrex tools check [id] [--kind <kind>] [--location local|wsl|kali]`,
  `tutrex doctor`), then planned explainably:
  `tutrex capabilities plan --profile recon-passive|recon-full|recon-active [--asset <ref>] [--exclude <id>] [--only <id>] [--dry-run]`
  (deterministic from recorded health/budgets/opt-ins/fresh runs; `--apply
  --approve` batch-installs missing pieces after one confirmation).
  Kinds are `executable`, `dataset` (e.g. SecLists in the
  shared per-user resources folder, detected system-first),
  `external-service`, and `harness-capability` (browser/web — self-reported
  by you at session start; the CLI cannot verify them). Health
  (`verified`/`present-unverified`/`degraded`/`missing`) and location are
  recorded per capability — detected-inside-WSL is not locally runnable.

## Source matrix (pick by the question being answered)

| Question | Sources (in order) | Mode / egress |
|---|---|---|
| Unknown subdomains / cert names | subfinder, crt.sh, dnsx (validate) | passive; crt.sh is query-metadata egress to a third party |
| Historical URLs/hosts | Wayback CDX, urlscan **search only** | passive query-metadata; urlscan *submit* is submit-content — barred by default |
| Hosts/ports/services (passive) | Shodan, Censys (**only with recorded per-service opt-in**; keys are env-var names only, never values, never in argv/logs) | passive query-metadata, may consume metered quota |
| Live web tech/status | httpx | active-light on authorized assets, budget-bound |
| Routes/JS surface | katana; in-app browser (isolated preferred) for SPA/network capture (HAR/JSONL → `recon ingest --source browser`); JS bundles → `recon ingest --source js` (quoted paths/URLs, swagger/graphql presence as notes) | active crawl / mapping; test accounts only |
| Content discovery | ffuf with a curated **short** SecLists subset | active; approval + rate/budget + lock; never password lists for recon |
| Ports/services (direct) | nmap | active; scope check + approval + budget, after passive data |

Egress levels: `none` < `query-metadata` (a domain/hostname/IP string goes
to a third party) < `submit-content` (content is published/retained by a
third party; separate level-specific approval, never in default plans).
Missing capability → approval workflow (`tutrex tools install` shows exact
argv/source/size before anything downloads; SecLists goes to the shared
user resources folder, never per-project, and refreshes atomically via
`tutrex tools update` clone-verify-swap under lock); declining substitutes
the fallback (e.g. crt.sh for subfinder) and is recorded. API services:
record the opt-in first (`tutrex capabilities optin <service>`), set a
metering budget (`tutrex sessions budget set service:<id>:queries <n>`),
and record actual usage after approved queries (`sessions budget consume
service:<id>:queries <n>`) — the planner blocks items whose estimate
exceeds remaining budget instead of letting you overspend. Corroboration:
the same host from ≥2 distinct sources upgrades its confidence hint
(never to verified on passive data alone); passive-index IPs classify as
`shared-infrastructure`, never ownership.

## Provider execution workflow (Phase C)

TUTREX itself never calls Shodan/Censys/urlscan (keys must not enter CLI
logs). The Agent executes approved queries with the OFFICIAL tooling
(Shodan/Censys CLI, or curl for urlscan search) using keys read from
environment variables by the shell/tool — never echoed, pasted into
commands TUTREX logs, or written to any project file. Gate order is
mandatory: `tutrex capabilities optin <service>` recorded →
`tutrex capabilities status` shows env set + opt-in + budget headroom →
run the query for AUTHORIZED domains/IPs only, saving raw JSON to a file →
`tutrex recon ingest --source <id> --file <raw> --query <q> --units <n>
--via <curl / shodan-cli / censys-cli / browser / file>` records provenance and
consumes the metering budget (over-budget ingest is blocked; raise the
budget deliberately, never bypass with silent retries). Output obtained
without metered API calls (web UI export) ingests with `--units 0`.
Shared-infrastructure IPs from passive indexes stay observations.

## Workflow

1. Start passive: user-provided material, records, and approved passive
   sources. Organize before you activate anything.
2. Record each observation with provenance and confidence:
   `tutrex journal append --type ObservationRecorded --summary … --target …`
   plus Application Map entries (`tutrex appmap add …`) marking
   `verified` only when evidence supports it, with evidence refs.
3. Classify assets: authorized / excluded / pending / unverified. New
   discoveries go to `pending` via `tutrex scope add pending <target>`
   (requires explicit user authorization to promote — never auto-promote).
4. Validate information: corroborate across sources, note contradictions
   as uncertainties, deduplicate assets and observations. Raw output goes
   through deterministic ingest, never freehand interpretation:
   `tutrex recon ingest --source <id> --file <raw> --query <q> [--question <q>]`
   (parsers: subfinder, httpx, dnsx, katana, ffuf, nmap, crtsh, wayback-cdx,
   shodan, censys, urlscan). It dedupes against prior observations/scope,
   classifies candidates (`candidate-new`/`already-known`/
   `wildcard-artefact`), and records the run. Unparsed output is stored
   raw and asserted as nothing. Review with `tutrex recon runs` /
   `tutrex recon observations`; re-ingesting the same
   question+source+query inside its TTL is skipped unless `--force`.
   Promote candidates deliberately: `tutrex scope add pending <target>`,
   AppMap entries stay unverified on passive data alone; shared IPs/CDN
   never imply ownership, ASN/CIDR never auto-expands scope. Hold results
   as an asset graph (host/url/endpoint/parameter/js-file nodes with
   provenance + confidence; historical-only nodes decay in priority) and
   score priority before any active step — see `bug-hunting-playbooks`
   (`references/recon-priority-dedupe.md`). JS-revealed endpoints are
   observed candidates: confirm with one scoped request before they are
   facts, and drop dead/third-party URLs visibly as likely-noise.
5. Only then propose active steps — each with tool, approval, rate/budget
   impact, exclusivity lock needs (multi-session), and completion criteria.
   Browser use (when you self-reported it available): isolated/in-app
   browser by default for JS-heavy mapping (routes, forms, network the app
   itself makes); the user's real Chrome profile only on explicit
   per-session direction — never persist its cookies/credentials, never
   inspect unrelated tabs. Screenshots are redacted before evidence use.
6. Close the phase by updating the Application Map and proposing the
   mapping/assessment next step (`tutrex plan next`).

## Expected outputs

- Structured, deduplicated observations with sources and confidence levels.
- An updated Application Map distinguishing fact from inference.
- A shortlist of pending assets awaiting authorization decisions.

## Error handling

- Tool output contradicts records → keep both, flag uncertainty, investigate.
- Missing tool → approval workflow (`tutrex tools check/install`); never
  improvise an unverified binary or script.
- Rate limits/budgets exhausted → stop, journal it, propose alternatives.

## Safety and scope considerations

Recon stays passive-by-default and inside authorized scope. Discovered
subdomains/hosts are never testing targets until explicitly authorized.
Passive third-party lookups about an authorized domain are observations;
any direct interaction with a discovered asset waits for promotion.
Respect request budgets and per-minute limits shared across all sessions.
API keys live only in environment variables (names may be recorded,
values never); a service whose opt-in is not recorded for this project is
not queried, however the env is set. `submit-content` egress to any third
party is opt-in-per-action and never part of a default recon plan.
