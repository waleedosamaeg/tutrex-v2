# Per-Class Playbooks

How to use: pick exactly one class per probe session. State preconditions,
run the ladder from the top, stop at the first rung that decides
confirm/reject. Change one variable per request. Every rung is a bounded,
in-scope request against test accounts only.

Common ladder discipline (all classes):

1. Baseline: the innocent request (own object, benign value, normal role).
2. Marker: a unique benign value you can recognise in any diff.
3. Single-variable mutation toward the vulnerability.
4. Confirm rung: the smallest proof of impact (see class).
5. Stop. Never continue to data extraction once impact is proven.

## IDOR / Broken Object Level Authorization (CWE-639, OWASP API1)

- Preconditions: two provided test accounts (victim-like test user A,
  attacker-like test user B) or one account + a known foreign test object.
  An object identifier observed in traffic/JS (never guessed from a range).
- Ladder: (1) A reads own object → baseline. (2) B reads own object →
  baseline. (3) B requests A's object id with B's session. (4) Compare.
- Confirm: B receives A's *non-public* data (or can mutate A's test object)
  where A's own baseline differs from a public/empty response.
- Reject: uniform 403/404 for foreign ids; B receives only the same public
  fields anyone receives; the id belongs to a public resource by design.
- FP traps: sequential ids alone are not a vulnerability; "hidden" admin
  ids in JS are information, not authorization bypass.
- Evidence: both sessions' requests/responses (redacted), role recorded via
  `--role`, endpoint + parameter fingerprint. Severity from data class via
  the Application Map sensitivity, not from the id's shape.

## Cross-Site Scripting (CWE-79) — reflected, stored, DOM

- Preconditions: injection point classified by context first: HTML body,
  attribute, JavaScript string, URL, or DOM source→sink (check the JS for
  `innerHTML`/`document.write`/`eval`-family sinks before probing).
- Ladder: (1) Unique benign marker `tutrexprobe7f3` → is it reflected?
  (2) Context break-out characters only (`"`, `'`, `<`, `` ` ``, `//`) —
  which survive unencoded? (3) Smallest execution proof for that context
  in a test browser/account. (4) Stored variants: submit marker, then view
  as the other provided role.
- Confirm: script executes in a victim-role browser context, or reaches a
  DOM sink unsanitised with attacker-controlled data.
- Reject: marker encoded/sanitised in that context; reflection only in a
  non-executable context (e.g. JSON with proper escaping); self-only with
  no victim role and no stored path (note it, do not inflate).
- WAF branch: if blocked, change exactly one thing (encoding/case) once and
  lower rate. Repeated blocks → stop; record context facts, not a bypass war.
- FP traps: reflection alone; `alert` in your own browser via DOM self-XSS
  with no attacker-controlled source; CSP headers questions are separate
  hardening items until execution is shown.

## SQL Injection (CWE-89) — prove, never dump

- Preconditions: parameterised endpoint identified from traffic; baseline
  response saved (status, length, error shape).
- Ladder: (1) Benign type break (`'` or `")` → error differential, single
  request. (2) Boolean differential: true-condition vs false-condition
  pairs. (3) Time differential only if boolean is inconclusive, minimal
  delay, once.
- Confirm: reproducible differential (content or timing) that tracks the
  injected condition and vanishes on the parameterised control.
- Reject: identical responses (parameterised query), input echoed as data,
  ORM-encoded errors with no differential.
- Hard stops: no UNION extraction, no schema enumeration, no data reads.
  Proof of differential is the finding; impact is argued from the class.
- FP traps: error pages mentioning SQL without a differential; WAF block
  pages mistaken for database errors.

## SSRF (CWE-918) — OOB or it did not happen

- Preconditions: a URL-fetching feature (webhook, import, preview, PDF
  render). An OOB callback receiver you control (e.g. `interactsh-client`
  with a unique token per probe) approved for this task.
- Ladder: (1) Feature fetches your own benign URL → baseline proves the
  fetch path. (2) Fetch your unique OOB token host → callback proves
  server-side reach. (3) Only in lab/own infrastructure: reachability
  proof to a benign internal marker you own.
- Confirm: OOB callback correlated to the exact request (token, timestamp,
  source), plus response/timing differential vs a blocked control host.
- Reject: fetch happens client-side; allowlist blocks foreign hosts
  uniformly; callback arrives for every control (shared egress noise).
- Hard stops: no cloud-metadata credential reads, no internal service
  exploitation. Reachability to your marker is the proof.
- FP traps: "the server fetched my URL" without token correlation; DNS-only
  callbacks from resolvers treated as HTTP reach.

## Authentication & Session (CWE-287/384/613, API2/API7)

- Preconditions: provided test accounts only; password-reset/spray classes
  only against accounts created for testing.
- Probes: reset-token entropy/lifetime/expiry reuse on your own accounts;
  session fixation (does the pre-auth token survive login?); logout
  invalidation (replay your *own* old cookie after logout); MFA step-skip
  on your own test account; credential-stuffing resistance questions are
  answered by rate-limit observation on test accounts, never by spraying.
- Confirm: your own token/session behaves insecurely in a way a stranger
  could exploit (predictable, reusable after expiry/logout, fixated).
- Reject: tokens rotate, expire, are single-use, HttpOnly/Secure/SameSite
  as claimed by observation.
- FP traps: missing flags alone without a browser-verified exploit path;
  long sessions on a remembered-device feature by design.

## Broken Access Control / Function-Level (CWE-862/863)

- Ladder: (1) Admin/low-priv test role matrix from the Application Map.
  (2) Low-priv role calls an admin-only endpoint observed in JS/traffic.
  (3) Compare against the anonymous control.
- Confirm: low-priv session receives/performs the admin action on a test
  object; anonymous control proves it is authorization, not public surface.
- Reject: uniform 401/403; endpoint is public by API design/docs.
- Evidence: role pair (anonymous/low/high) triple is the strongest artifact
  shape — save all three.

## File Upload & Path Handling (CWE-434/22/73)

- Ladder: (1) Benign test file (your text marker) upload → where stored,
  how served? (2) Extension/content-type mismatch on your own file.
  (3) Path traversal markers (`../` family) against your own test file name.
- Confirm: stored file is executed/rendered dangerously, or traversal
  reaches files outside the upload root (prove with your own planted
  marker file only).
- Reject: server-side rename + content sniffing protection + private
  storage with authorised download checks the traversal.
- Hard stops: web-shell equivalents are prohibited; a harmless marker file
  that executes as your chosen content type is sufficient proof.

## Business Logic, Race & Workflow (CWE-840 family)

- Preconditions: explicit workflow in the Application Map (checkout,
  coupon, quota, approval steps) and test objects you may mutate.
- Probes: step-skip (call step 3 without step 2 on your test order),
  negative/zero quantity or price tampering on your own cart, idempotency
  replay (same request twice — duplicate credit?), parallel-submit race
  only in test/lab scope with low counts.
- Confirm: state your test account should not reach, reached and persisted.
- Reject: server recomputes price/state authoritatively; replay is a no-op.
- FP traps: client-side-only price display; "race" that needs 10k requests
  is a design discussion, not a finding — keep counts tiny and bounded.

## API-Specific (OWASP API Top 10)

- BOLA: see IDOR playbook with object ids across your two test accounts.
- Mass assignment: add one unexpected field (e.g. a role flag) to your own
  test object's create/update request; confirm only if the server persists
  and honours it on read-back.
- Excessive data exposure: compare API response fields to what the UI uses;
  confirm only if sensitive fields (tokens, internal flags, other users'
  data) are exposed to the calling role.
- Lack of rate limiting: bounded counting on your test account (tens of
  requests), never a flood. Absence on login is severity-context, not proof
  of stuffing success.
- Do not assume GraphQL introspection is a finding: it matters only when
  combined with unauthorised field/object access proven by the above.

## Misconfiguration & Information Disclosure

- Probes: TLS configuration behaviour on the authorised host, security
  headers vs the app's own claims, directory listing on your path,
  verbose errors with your own bad input, exposed `.git`/backup artefacts
  by HEAD/GET existence only.
- Confirm: exploitable config (not merely unfashionable) or sensitive data
  actually reachable by an unauthorised role.
- Reject/downgrade: missing header alone is hardening/info unless chained
  (see finding-correlation); version banners are inventory, not findings.
- FP traps: CORS `*` on a public unauthenticated resource; stack traces
  with no exploitable path; robots.txt entries treated as vulnerabilities.

## WAF / Blocking Branch (all classes)

1. Record exactly what was blocked (status, body marker) as evidence.
2. Slow down; change one variable (encoding or case); retry once.
3. Still blocked → stop the class for this asset, journal the block, and
   pivot to other surface. Evasion campaigns are out of scope by policy.
4. A block page is evidence of filtering, never of the underlying bug.
