# Recon, Priority, Bounded Execution & Dedupe

## Asset-graph thinking (S1)

Hold the target as a small graph, and record it that way (Application Map
sections + recon observations + finding links):

- Nodes: host, ip, url, endpoint, parameter, js-file, role, object-id,
  data-category, technology (with observed version + confidence).
- Edges: resolves-to, serves, calls, references-object, owned-by-role,
  stores (sensitivity).
- Every node carries provenance (which tool/observation/session saw it) and
  a confidence: observed > corroborated-by-two-sources > inferred.
- Decay: a years-old Wayback host with no current DNS corroboration is a
  historical node, not a live target — weight it last.

## Recon fan-out: one question, one source, passive first (S2)

| Question | First source | Fallback / corroboration | Notes |
| --- | --- | --- | --- |
| Unknown subdomains | subfinder | crt.sh (CT logs) | Wildcard cert names are artefacts, not hosts |
| Are candidates alive / tech? | httpx (status, title, tech[]) | dnsx resolution | Active-light: authorised assets only, budget-bound |
| Historical URLs / parameters | Wayback CDX | urlscan **search** (never submit by default) | Third-party URLs are noise candidates |
| Routes & JS surface | katana `-jsonl` | isolated browser network capture (SPA) | Extract endpoints from JS with evidence refs |
| Ports/services (passive) | Shodan/Censys **only with recorded per-service opt-in** | — | Query-metadata egress; env key names only, never values |
| Ports/services (direct) | nmap after passive data | — | Scope + approval + budget + lock |
| Content discovery | ffuf with curated short SecLists subset | — | Never password lists; never unbounded |

**Sequencing rule:** the httpx/dnsx/katana/ffuf/nmap rows are the *active*
steps. If D0 detection says CDN and D2 verified an origin (scope-promoted),
run those active steps against the origin **first** (Host/SNI = target
name) — fuzzing and crawling the edge first burns budget on WAF blocks,
JS challenges, and edge rate limits and teaches you about the CDN, not the
app. Only when no origin verifies (or the origin only accepts provider
ranges / mTLS / the programme excludes origins) do the same steps run
through the edge, and the path used is recorded per run. Passive rows
(subfinder, CT, Wayback, mail/DNS records) always come before both.

Exact wordlists (shared SecLists dataset, selected per task):
`Discovery/Web-Content/common.txt` for web paths,
`Discovery/DNS/subdomains-top1mil-5000.txt` for DNS names. Route output
through `tutrex recon ingest --source <id> --file <raw> --question <q>`;
TTL-skip fresh repeats instead of re-running for volume.

JS/API surface honesty: endpoints found in bundles, OpenAPI documents, or
browser traffic are *observed candidates*. Claim one only after a scoped
request confirms it exists; crawlers also emit dead and third-party URLs —
classify and drop them visibly (likely-noise), do not silently keep them.

Secret scanning caution: if a likely secret appears in JS/traffic you were
authorised to capture, record only its type + location ref (redacted),
never the value, and treat validity as unproven until a scoped, safe check
with permission confirms it.

## CDN edges are not finished recon (P1B)

Detect the edge before anything else (`cdncheck`, header/CNAME tells in
`origin-ip-discovery.md` D0). A host behind Cloudflare/Akamai/Fastly/
CloudFront/Azure/Imperva/Sucuri is the *start* of recon: grey-cloud names
(mail, vpn, dev, staging, admin, gitlab, grafana… — the nearly-never-proxied
classes), CT logs, MX/SPF/Received chains, historical DNS, cert reuse, and
AAAA records frequently expose the origin. Any candidate origin is the
highest-priority P2-01 item, but remains an observation until scope
promotion and host-header verification (3-of-4 axes + negative control);
tunnels/serverless edges with no origin are reported as such (D6), and a
programme that excludes origin IPs ends the hunt (OI-55). Full OI-01–OI-55
procedure: `origin-ip-discovery.md`.

## Priority scoring (S4) — decide before probing

Score each candidate surface 1–5 per factor, multiply, divide by cost:

`priority = exposure × novelty × auth-surface × tech-risk × impact-potential / validation-cost`

- exposure: unauthenticated = 5 … admin-only behind VPN = 1.
- novelty: new feature/endpoint/recently-changed workflow = 5 …
  long-stable, well-trodden = 1.
- auth-surface: touches identity, roles, object ownership = 5.
- tech-risk: end-of-life/unpatched *observed* version = 5; current = 1.
- impact-potential: sensitive data category (Application Map) = 5.
- validation-cost: needs 2 accounts + OOB + browser = 4–5; single request
  differential = 1.

Write the winning surface and its score into the task objective so a second
session can audit the choice. Re-score when the map changes.

## Bounded execution rules (S6)

- One variable per request; ladders in playbooks.md start benign.
- Concurrency: low and explicit per task (default 1–5); exclusive locks for
  active work in multi-session projects.
- Budgets: consume before the batch; when exhausted, stop and journal —
  budget exhaustion is a normal outcome, not an error to route around.
- Rate: honour scope `limits` per minute; a 429/WAF block is a signal to
  slow down once, then stop that class (see WAF branch).
- Timeouts on every probe; record tool + version in provenance.
- Content discovery: curated short subsets only (above), authorised hosts
  only, results are observations until scope-promoted and verified.

## Dedupe fingerprint (S9) — before every `findings create`

Fingerprint = `normalised-host + class/CWE + endpoint-path + parameter +
payload-family + observed-as-role`.

1. Search existing findings for the same fingerprint; check recon
   observations and coverage for the same surface.
2. Same fingerprint → add evidence to the existing finding (or link
   `duplicate-of` with rationale), do not create a twin.
3. Same root cause, different surface → create separately and link
   `same-root-cause`; chains/keystones then do their job.
4. Cross-run/TTL: re-ingesting the same recon question inside its TTL is
   skipped by design — use `--force` only when inputs actually changed.

## Coverage honesty (S10 input)

Mark a coverage domain `reviewed` only with evidence refs naming what was
actually exercised (roles, endpoints, playbooks run). "Scanner ran" covers
the scanner's classes only. Remaining work strings are the next session's
map — write them like directions, not apologies.
