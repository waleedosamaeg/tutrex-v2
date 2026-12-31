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
- Budgets are transactional counters in the shared DB: parallel sessions
  cannot collectively exceed project limits.

Residual-risk honesty: prompt-level rules alone are never treated as
enforcement, and OpenCode's shell scanner is best-effort — hence the narrow
allowlist plus CLI routing. The optional plugin hardens journaling but
memory correctness never depends on it.

## Privacy & data integrity

- Secrets (authorization headers, cookies, tokens, passwords, keys, JWTs)
  are redacted before persistence in journals, findings, snapshots, and
  reports. Raw evidence lives under `.tutrex/evidence/raw/` and is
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
