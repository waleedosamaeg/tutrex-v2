# Scope matching rules (reference)

Implemented by `tutrex scope check` (src/scope.ts in the TUTREX CLI).

- `example.com` — exact host only.
- `*.example.com` — proper subdomains only (`a.example.com`), never the apex,
  never `example.com.evil.test`, never `evil-example.com`. String-suffix on
  a dot boundary is enforced at DNS-label level, not substring level.
- `https://api.example.com/path` — matches origin host `api.example.com` exactly.
- `192.0.2.10` — exact IP. `192.0.2.0/24` — numeric CIDR containment
  (IPv6 CIDR supported the same way). IPv4 and IPv6 never cross-match.
- Excluded rules beat authorized rules. Authorization must be `granted`
  with a declaration, otherwise nothing is authorized.
- `pending` assets are observations awaiting a user decision.

Examples that must NOT authorize: `notexample.com`, `example.com.evil.test`,
`examplecom`, userinfo tricks (`https://example.com@evil.test` → host is
`evil.test`), trailing-dot variants are normalized (`example.com.` ≡ example.com).
