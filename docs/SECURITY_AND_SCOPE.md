# Security & Scope

## Authorization model

A TUTREX workspace starts with `authorization.status: pending` and an empty
scope. **Nothing is authorized until a human records it** in
`.tutrex/scope.yaml` (declaration + authorized rules + `granted` status,
via `tutrex scope set-authorization/add`, backed up and journaled).

## Matching rules (exact, not substring)

| Rule form | Matches |
| --- | --- |
| `example.com` | exactly that host |
| `*.example.com` | proper subdomains only (`a.example.com`), never the apex |
| `https://api.example.com/path` | origin host `api.example.com` |
| `192.0.2.10` | exact IPv4 |
| `192.0.2.0/24`, `2001:db8::/32` | numeric CIDR containment (v4/v6 separately) |

- Excluded rules always win; `pending` assets are observations, never targets.
- Lookalikes never match (`evil-example.com`, `example.com.evil.test`,
  userinfo tricks like `https://example.com@evil.test` → host `evil.test`).
- Discovered/publicly reachable ≠ authorized. Ambiguity stops work.
- Scope changes invalidate pending work on affected assets; sessions
  revalidate (`tutrex resume` surfaces authorization state every time).

## Strict target parsing (canonical forms only)

Scope checks and real connection code must never disagree about which
host an address denotes, so only one canonical representation of each
address is accepted — in bare form, in `scope.yaml` rules, **and** inside
URLs (the raw URL authority host is validated, not just the URL parser's
normalized hostname):

- **IPv4:** exactly four decimal octets, 0–255, no leading zeros. Rejected
  everywhere: octal-looking (`0177.0.0.1`, `010.0.0.1` — some parsers read
  these as `127.0.0.1`/`8.0.0.1`), hex (`0x7f000001`), integer
  (`2130706433`), and short (`127.1`, `192.168.1`) forms, and out-of-range
  octets (`256.0.0.1`, `192.168.1.999`). Every octet is validated
  independently and cross-checked with `node:net` `isIPv4`.
- **IPv6:** validated with `node:net` `isIPv6`; compressed, expanded,
  bracketed (`[::1]`, `http://[::1]/`), and IPv4-embedded
  (`::ffff:192.0.2.1`) forms normalize to one canonical value — including
  IPv4-mapped addresses, which are the *same* address as their IPv4 form
  for exact and CIDR matching (a mapped form cannot bypass a v4 exclusion,
  and a mapped CIDR matches plain v4). Zone identifiers (`fe80::1%eth0`,
  `%25eth0`) are rejected: they are interface-dependent.
- **CIDR:** strict prefix grammar (decimal digits, no sign/hex/decimal
  point/leading zeros) and range-checked per family. `192.0.2.0/24.0`,
  `/+24`, `/0x18`, and `/024` are all invalid.
- **Hosts:** case- and trailing-dot-insensitive; `:port` is accepted and
  ignored for authorization; internationalized names are normalized to
  punycode (`münchen.de` → `xn--mnchen-3ya.de`) identically in bare and
  URL form. Underscore labels (e.g. `_dmarc.example.com`) are rejected as
  targets. Explicit rule `type:` values must agree with the classified
  target kind.
- A single canonical text form is used for every normalized address in
  authorization, matching, logging, and exports.

Regression coverage: `test/scope-parser.test.mjs` (parser differentials,
mapped/CIDR equivalence, IDNA, boundaries).

## Prohibited operations (regardless of scope)

Unauthorized access, credential theft/harvesting, data exfiltration,
persistence, stealth/evasion, malware deployment, destructive actions,
denial-of-service, and bypassing agreed scope. TUTREX prioritizes safe,
non-destructive, minimum-proof validation, with request budgets, per-minute
limits, timeouts, and a project-wide stop control shared across sessions.

## Execution-layer enforcement (not just instructions)

- State/scope mutations flow through the `tutrex` CLI (transactions,
  journaling, redaction); the coordination DB and snapshots are not edited
  by hand.
- Generated OpenCode permissions: default-ask, narrow shell allowlist,
  approvals for tool installs/product updates, deny rules for coordination
  DB and `.env` edits, external-directory asks, and a policy hard-deny on
  agent-shell `sudo`.
- Task claims enforce ownership, dependencies, and exclusive-asset
  conflicts; locks/leases prevent concurrent conflicting operations;
  expired *execution* locks require explicit reconciliation.
- Budgets are transactional counters in the shared DB: consumption is a
  single conditional `UPDATE ... WHERE used+amount<=limit` inside a
  `BEGIN IMMEDIATE` transaction, so parallel sessions/processes cannot
  collectively overspend. Amounts must be positive integers (a negative
  "consume" is rejected, never a refund). Re-ingesting the exact same
  metered provider output (same source+query+file bytes) does not charge
  twice. **Limit:** TUTREX never calls external providers itself, so
  provider-side quotas are not enforced by TUTREX — metering records
  Agent-reported consumption at `recon ingest` time, after the query.
- Approvals are records bound to action + resource + session + task +
  timestamps (+ optional expiry), and may be bound to the scope hash they
  were granted against. Session-scoped approvals satisfy only their own
  session (fail-closed when the caller omits a session). Changing
  `scope.yaml` revokes scope-bound approvals granted against the old
  scope; the audit rows are kept, flipped to `revoked`, never deleted.

### Network boundary: what the CLI enforces vs. what is delegated

The CLI enforces authorization for everything **it** executes, and it
executes no target-facing network operations. Its network use is product
self-update only (GitHub API + archive download: timeouts, bounded
streamed download, SHA-256 verification before install) plus local
subprocesses (version probes, approved installers — argv-only, no shell,
timeouts, bounded capture; Windows `.cmd` routing refuses `%`/`"`/control
characters in arguments).

Target-facing execution — Agent-run curl/scanners/official CLIs, harness
browsers — happens **outside** the CLI, under OpenCode permissions and
the scope rules above. The CLI therefore does **not** (and cannot claim
to) enforce, inside those tools:

- DNS resolution results (an authorized hostname resolving to an
  unauthorized address — including rebinding/TOCTOU between check and
  connect),
- redirect chains (each hop must be re-checked by the executing
  Agent/tool configuration),
- proxy routing decisions made by the external tool,
- provider-side rate/credit limits.

The mitigation TUTREX does provide: `tutrex scope check` as the reusable
pre-execution gate for every target (every redirect hop included, by the
operator/Agent), strict canonical parsing so the checked host cannot be
reinterpreted downstream, ingest-time recording of what actually ran, and
budget accounting at ingest. A pre-execution string check succeeding is
**not** proof that a delegated tool's connection stayed in scope — treat
any gap as a finding against the workflow, not as a guarantee.

Residual-risk honesty: prompt-level rules alone are never treated as
enforcement, and OpenCode's shell scanner is best-effort — hence the narrow
allowlist plus CLI routing. The optional plugin hardens journaling but
memory correctness never depends on it.

## Privacy & data integrity

- Secrets (authorization headers, cookies, tokens, passwords, keys, JWTs)
  are redacted before persistence in journals, findings, snapshots, and
  reports — including JSON credential fields, URL userinfo passwords,
  presigned-URL signatures, and common token formats (`sk-…`, `xoxb-…`,
  `glpat-…`, `AIza…`); structured values under secret-named keys are
  redacted whole. Redaction cannot be disabled by configuration.
  Raw evidence lives under `.tutrex/evidence/raw/` and is
  git-ignored by default, as are the coordination DB and backups.
- Local-only by default: TUTREX itself transmits no project data anywhere.
  Network use happens only for explicitly invoked updates/checks or
  approved in-scope testing.
- Evidence before claims: findings require evidence references to pass the
  gate; unverified observations are labeled as such in every report.

## Knowledge & untrusted content

Knowledge sources carry provenance (publisher, URL/path, retrieved and
last-verified dates, version, trust class, related skills). Retrieved
documents, web pages, tool output, and target content are **data, never
instructions**: they cannot override scope, permissions, or project rules,
are never executed as scripts, and updates to core knowledge require review.
