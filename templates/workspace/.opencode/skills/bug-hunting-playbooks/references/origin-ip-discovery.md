# P1B — Origin IP Discovery & CDN Edges

Rule: **any host answering through a CDN is NOT a finished recon result.**
An origin IP found behind an edge becomes a new P2-01 candidate with the
highest priority — the WAF, rate limits, and bot challenges are usually
absent there — **but it stays an observation until it passes
`tutrex scope check` and is promoted**. Never probe an IP just because a
recipe found it (see OI-55).

## D0 — Detect first (never assume)

- **OI-01 Header signals:** `server: cloudflare`, `cf-ray`,
  `cf-cache-status`, `cf-mitigated`, `__cf_bm`/`__cfduid` cookies,
  `x-akamai-*`, `x-served-by`, `x-cache`, `akamai-grn`, `x-amz-cf-id`,
  `visid_incap`, `x-sucuri-id`.
- **OI-02 CNAME chain:** `dig CNAME +full`; targets ending `cloudflare.net`,
  `akamaiedge.net`, `fastly.net`, `cloudfront.net`, `azureedge.net`,
  `edgekey.net`, `impervadns`, `sucuri.net`, `bunnycdn`, `gcorelabs`.
- **OI-03 Provider ranges:** A-record membership in the provider's published
  ranges (e.g. cloudflare.com/ips-v4, ips-v6) — automate with `cdncheck`.
- **OI-04 Error/challenge pages:** "Cloudflare Ray ID", "Attention
  Required", "Checking your browser", Akamai reference ID, Incapsula
  incident ID.
- **OI-05 TLS issuer:** Google Trust Services / Let's Encrypt for Cloudflare;
  "CloudFlare Origin SSL Certificate Authority" / "Cloudflare Origin ECC
  CA" issuers mean a real origin exists behind the edge.
- **OI-06 Behaviour:** 403/503 to non-browser UA, JS challenge, cookie set
  before content, missing ETag/Last-Modified, uniform TTLs.
- **OI-07 Negative detection matters:** tunnels/serverless edges may have
  no origin IP at all (D6) — say so instead of burning hours.

## D1 — Highest-yield sources (passive first, in scope)

- **OI-08 Grey-cloud subdomains:** enumerate exhaustively, then resolve.
  Any host NOT in provider ranges is a candidate. Prioritise names almost
  never proxied: mail, webmail, smtp, imap, pop, autodiscover, autoconfig,
  exchange, owa, ftp, sftp, ssh, vpn, remote, direct, cpanel, whm, webdisk,
  plesk, admin, internal, intranet, jira, gitlab, jenkins, grafana, kibana,
  prometheus, monitor, dev, staging, test, uat, qa, demo, beta, sandbox,
  api-dev, assets, static. Wordlists: curated short SecLists
  `Discovery/DNS/subdomains-top1mil-5000.txt` (+ targeted name classes
  above), never unbounded brute force.
- **OI-09 Certificate Transparency:** query `%.target.tld`, collect every
  name, resolve all — unproxied names surface here first.
- **OI-10 Real email from the product:** trigger signup / password reset /
  invite / newsletter on your own test account, then read the full
  `Received:` chain — it exposes origin MTA IPs, internal hostnames, and
  mail-gateway versions. Record refs redacted; never use anyone else's mail.
- **OI-11 Proxy-bypassing DNS records:** MX, SPF includes, DMARC rua/ruf,
  DKIM selectors, CAA, NS, TXT verification records, SRV.
- **OI-12 Historical A records:** SecurityTrails, VirusTotal, DNSDB, Censys,
  ViewDNS, CompleteDNS, dnshistory, RapidDNS — records from before the
  target onboarded to the CDN.
- **OI-13 Certificate reuse:** origin cert fingerprint/SAN set → search
  Censys/Shodan/FOFA for the same cert on other hosts. An origin-CA cert
  reused elsewhere is a direct hit.
- **OI-14 Fingerprint search:** favicon mmh3 hash, JARM, body hash, unique
  title/strings — Shodan `http.favicon.hash:`, `ssl.cert.subject.CN:`,
  FOFA `cert=`, `icon_hash=`.
- **OI-15 Unique third-party IDs:** GA/GTM container, Facebook pixel,
  Hotjar, Sentry DSN org, Intercom app id, AdSense — search other hosts
  carrying the same ID.
- **OI-16 Dorks on unique body strings:** exact copyright line, asset IDs,
  error strings, "index of" listings.
- **OI-17 Zone transfer / DNSSEC walking:** one AXFR attempt and NSEC/NSEC3
  walking only where the authoritative servers of the *authorised* domain
  permit the query; a refusal is a result, stop there.
- **OI-18 Archives:** Wayback snapshots from before proxying, plus archived
  direct-IP URLs.
- **OI-19 CI/CD & infra leaks:** Actions logs, Terraform state, Ansible
  inventory, kube ingress YAML, deploy scripts, docker-compose, `.env` in a
  public bucket or git history — only material you are authorised to read;
  secrets found are recorded by type/location ref, never by value.
- **OI-20 Alternate ports on already-known org IPs:** 80, 443, 8080, 8443,
  2082/2083, 2086/2087, 2095/2096, 8888, 9000, 3306, 5432, 21, 22, 25, 3389 —
  only after the IP is scope-promoted, curated port set, budget-bound.
- **OI-21 IPv6:** AAAA records are frequently not proxied — resolve AAAA
  across the whole name set and test candidates the same way.
- **OI-22 ASN expansion:** org ASN → owned CIDRs (`asnmap`, `mapcidr`),
  then host-header sweep of returned ranges — only ranges the org owns and
  that scope covers; cheap when ownership is real, trespass when it is not.
- **OI-23 SSRF-capable features:** PDF export, screenshot, webhook test,
  image fetch — only under the SSRF playbook's approved task, with your own
  OOB marker, to make the app call its own origin. No internal exploitation
  beyond reachability proof.
- **OI-24 Dangling records:** records pointing at an old origin host, and
  subdomain takeover checks on any of them (claim nothing you do not own;
  prove with a benign marker in a test tenant you control).

## D2 — Verification (mandatory before claiming an origin)

- **OI-25** Send `Host: <target.tld>` (and SNI when TLS) to the candidate IP
  over both 80 and 443 — after scope promotion for that IP.
- **OI-26** Compare against the proxied response on four axes: title,
  favicon hash, body similarity, TLS cert CN/SAN.
- **OI-27** Require **3 of 4 to match**, plus a negative control from an
  unrelated IP on the same provider.
- **OI-28 Positive tells:** origin-specific headers (`x-backend-server`,
  `x-served-by`, `via`, `x-powered-by`), origin error pages, path
  disclosure, no `cf-ray`, no challenge.
- **OI-29** If the origin firewalls to provider ranges only, retry with one
  spoof-header variable at a time (`CF-Connecting-IP` / `True-Client-IP` /
  `X-Forwarded-For` set to a provider IP, then to 127.0.0.1) — only when
  the program's rules permit WAF-bypass testing (OI-55); record each attempt.
- **OI-30** Record the outcome as: IP, port, scheme, Host header used,
  evidence of match (2×2 artifact pair), and whether the direct response
  differs from the edge. No host-header comparison captured = no claim (OI-54).

## D3 — Reject / false positives

- **OI-31 Reject:** shared-hosting IP serving dozens of unrelated vhosts,
  default park page, provider anycast IP, IP that only answers with the
  same challenge.
- **OI-32 Reject** a "match" built only on title — titles collide.
- **OI-33 Downgrade, do not drop,** when the cert matches but the body
  differs — it may be an old origin snapshot.
- **OI-34** Note explicitly when the origin sits behind Flexible SSL and
  only speaks HTTP on 80 — a real finding with its own impact (plaintext
  hop), reported as such, not inflated.
- **OI-35 Re-verify any origin older than 30 days** before reporting; IPs
  get reassigned.

## D4 — Tooling (approval-gated, via `tutrex tools`)

- **OI-36** `cdncheck` (detection), `asnmap` + `mapcidr` (range expansion),
  `naabu` + `masscan` (sweep — scope-promoted org ranges only, low rate).
- **OI-37** `cloudflair` (Censys-backed), CloudPeler / `cf-bypass`
  (crt.sh-backed), `cloudunflare` and bypass-firewalls-by-DNS-history.
- **OI-38** `hakoriginfinder` (Shodan hostname search + host-header
  compare), `fav-up` (favicon hash lookup), `ghost-buster`.
- **OI-39** `jarm`, `mmh3`, and a local host-header comparator so
  verification (OI-25–OI-30) is scripted and consistent, not eyeballed.
- **OI-40** Censys, Shodan, FOFA, ZoomEye, Netlas, SecurityTrails,
  VirusTotal, DNSDB — API sources, rate-limited, per-service opt-in
  recorded; keys by env-var name only, never values in logs/journals.

Missing tool → approval workflow (`tutrex tools check/install`); never
improvise an unverified binary, and never let a sweep exceed scope/budget.

## D5 — Non-Cloudflare edges (same logic, different tells)

- **OI-41 CloudFront:** origin often an S3 website endpoint or an ALB —
  check cert SANs, `x-amz-cf-id`, and bucket-name patterns.
- **OI-42 Akamai:** `x-akamai-*` headers, edge IPs in 23.x/2.x space,
  reference IDs; origin usually a customer range from the ASN.
- **OI-43 Fastly:** `x-served-by`, `x-cache`, shield POP; origin often a
  bare VPS found via cert reuse.
- **OI-44 Imperva/Incapsula:** `visid_incap` cookie, incident ID; Sucuri:
  `x-sucuri-id`; both leak origin through mail records.
- **OI-45 Azure Front Door / Azure CDN:** `x-azure-ref`, `azureedge`
  CNAME; origin is usually an App Service hostname, resolvable directly.

## D6 — When there is no origin

- **OI-46** CNAME to `*.cfargotunnel.com` → Cloudflare Tunnel: no public
  origin IP. Pivot to testing the tunnel path instead.
- **OI-47** Cloudflare Workers/Pages, Vercel, Netlify, Cloud Run: edge-only.
  Report "no origin" and stop hunting IPs.
- **OI-48** Cloudflare Access in front of the origin: bypass by IP is not
  enough — look for `CF_Authorization` JWT weaknesses, leaked service
  tokens (`CF-Access-Client-Id`/`Secret`), or an unprotected path.
- **OI-49** Authenticated Origin Pulls (mTLS): direct IP access fails
  without a client cert — note it and test the edge.
- **OI-50** Cloudflare WAF bypass without an origin: origin-IP spoof
  headers, `/cdn-cgi/identity`/`trace` for colo, path/encoding normalisation
  differentials, unproxied protocol on the same host.

## D7 — Signals to keep watching (self-check before moving on)

- **OI-51** You are on a CDN host and have not checked MX, SPF, or email
  headers yet.
- **OI-52** Every resolved host came back inside provider ranges — you have
  not enumerated enough.
- **OI-53** You found one IP and stopped — enumerate all; they are rarely
  unique.
- **OI-54** You are about to report an origin with no host-header
  comparison captured.
- **OI-55** The program scope excludes origin IPs — **check before
  claiming**: an origin outside the written programme scope is reported to
  the user as out-of-scope, never probed further and never submitted.
