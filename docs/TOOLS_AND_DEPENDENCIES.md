# Tools & Dependencies

## Two different things called "installation"

1. **Installing TUTREX** — release archives with a bundled Node runtime
   (see `INSTALLATION.md`). Per-user, no admin, opt-in PATH changes,
   checksum-verified updates with rollback.
2. **Installing project tools** (this document) — optional utilities a
   workflow may need (git, curl, jq, nmap, subfinder, …). Project-scoped,
   approval-gated, verified, and recorded. TUTREX bundles **no**
   third-party security tools.

## Tool registry

Definitions (built-in catalog + your `.tutrex/tool-registry.yaml` entries)
carry: id/name/description/purpose, official URL + release source, supported
OS/arch, detection and version commands, install methods (OS package
managers as argv arrays, or guidance-only official instructions), privilege
needs, dependencies, license, checksum metadata where available, update
policy, uninstall path, and security notes. Runtime status (present/missing/
installed/failed, version, path, source, `tutrexInstalled`) is tracked in
the coordination store and survives restarts/compaction.

Add your own with `tutrex tools add <definition.yaml>`: entries are
schema-validated (argv arrays only — shell-string installers are rejected).

## Capability kinds, health, and locations

Since Phase A of the Capability Layer (`docs/CAPABILITY_LAYER.md`), every
catalog entry also carries a `kind` — `executable`, `dataset`,
`external-service`, or `harness-capability` — plus `phases`, a
passive/active `mode`, `auth`, and an egress level (`none` <
`query-metadata` < `submit-content`; submit-content is never in default
plans). Detection matches the kind: executables on PATH, **datasets by
sentinel files** (SecLists: system install such as `/usr/share/seclists`
first, else one shared per-user copy at
`<userDataRoot>/resources/seclists` acquired by an approval-gated shallow
`git clone` whose size/source/exact argv are shown beforehand), and
**services by env-var name presence only** (values are never read into
state, journals, or output; `shodan`/`censys` additionally require a
recorded per-project opt-in before any use, and TUTREX itself never calls
providers — the Agent runs approved queries and records provenance via
`tutrex recon ingest`). Recorded status gains **health**
(`verified`/`present-unverified`/`degraded`/`missing`; a service with a
key set is honestly only `present-unverified` until an approved provider
check) and **per-location records** (`local|wsl|kali|docker` —
`tools check --location wsl` probes existence/version inside WSL as
detection only; executing inside WSL/Kali is a deferred follow-up).
Harness capabilities (in-app browser, real-Chrome profile, web
fetch/search) are self-reported by the running Agent and stay `unknown`
to the CLI until then. Raw recon output should flow through
`tutrex recon ingest` (deterministic parsers, dedupe/classify, redacted
evidence copy, question-keyed run registry with TTL) rather than being
interpreted freehand each session.

Phase B adds the **capability planner**: `tutrex capabilities plan
--profile recon-passive|recon-full|recon-active` computes, from recorded
state only, an explainable per-item plan (question answered, health/
location, egress, opt-in state, estimated units against the existing
budget store — metered services use `service:<id>:queries` keys and are
blocked when headroom is insufficient, fresh-run skips, and automatic
fallback substitution such as crt.sh for subfinder). Maintainers deselect
with `--exclude`/`--only`; `--dry-run` guarantees no queries, installs, or
budget use. `--apply` batch-installs missing executable/dataset items
through the same approval-gated install core after a single confirmation.
Service opt-in is a real recorded mechanic (`capabilities optin|optout`,
latest approval decision wins; env values are never accepted). Browser
HAR/JSONL captures and JS-bundle text now ingest through the same
pipeline, corroboration across distinct sources upgrades confidence
hints, passive-index IPs classify as shared-infrastructure, and shared
datasets refresh via **atomic clone-verify-swap updates** under an
exclusive dataset lock (`tutrex tools update <dataset> --approve`).

Phase C completes the provider story **without TUTREX calling providers
itself** (keys would enter process logs): catalog guidance for
Shodan/Censys/urlscan now documents the official execution workflow —
recorded opt-in (`capabilities optin`), env-held keys,
`tutrex capabilities status` to verify env/opt-in/budget headroom, the
Agent runs the official CLI or curl search itself for authorized
assets and saves raw JSON, then `tutrex recon ingest --source <id>
--file <raw> --query <q> --units <n> --via <how>` records provenance in
the run registry and consumes the `service:<id>:queries` metering
budget (blocked before persist when unconfigured or exhausted;
`--units 0` for non-metered retrieval such as a web-UI export).

## Approval workflow (enforced by the CLI)

```bash
tutrex tools check nmap            # is it actually missing? alternatives?
tutrex tools install nmap          # prints plan: source, exact argv, privileges, why
# -> approve explicitly (prompt or --approve); elevation is never silent:
#    either TUTREX prints the exact elevated command for you to run, or you
#    re-run with --sudo after approval. Agent shell sudo is policy-denied.
tutrex tools verify nmap           # exists → version → harmless check
```

Post-install verification records source, version, path, approval id, and a
journal event. Failures are recorded as failed — the capability is never
pretended available. Declining records the decline; the workflow continues
with an alternative or a clearly blocked task.

Updates/removals apply only to tools TUTREX installed and registered
(`tutrexInstalled`), unless you pass `--force` with approval for a
user-managed tool. Nothing is upgraded as a side effect of an unrelated task.

## OpenCode dependency

Detected independently (`tutrex doctor`, `tutrex opencode check`): presence,
path, version. Missing OpenCode is reported with the official documentation
path; TUTREX installs/initializes without it. Installing or updating
OpenCode is its own approval-gated operation via the official docs
(`tutrex opencode install-guide`) — never bundled into TUTREX updates, never
touching your existing OpenCode configuration unexpectedly.

## Platform/package-manager detection

`doctor` reports detected package managers (winget/scoop/choco on Windows;
apt/dnf/pacman/apk/zypper on Linux; brew on macOS) and chooses install
methods accordingly. With no package manager, installs degrade to guidance
with official sources — never to improvised downloads.
