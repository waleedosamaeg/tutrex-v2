# Verification & Evidence — turning a candidate into a finding

A candidate becomes a finding only when a stranger, given your artifacts,
reaches the same conclusion. Everything in this file is how you earn that.

## The artifact pair rule

For every candidate, save BOTH artifacts under `.tutrex/evidence/raw/<task>/`
(redacted copies; raw originals stay local and git-ignored):

1. **Baseline artifact** — the innocent request/response (own object, benign
   value, authorised role, control host).
2. **Injected artifact** — the single-variable mutation that proves impact.

A finding whose evidence refs do not resolve to real files (verify with
`ls`/hash before linking) is not ready for the gate. One ref per artifact,
provenance in the journal: tool + version, target, timestamp, task, role.

## Baseline-vs-injected diff

Compare structurally, not by eyeball: status code, response length, key
headers, error shape, timing band, and body markers. State the differential
in one sentence ("foreign object id returns victim's email field; own-id
control returns same shape; anonymous control returns 401"). No sentence,
no finding — keep it suspected with the differential as the missing piece.

## Double-confirm

Repeat the proof once more, unchanged. Where the class allows, separate the
repeats by role or time (IDOR: re-run as the second account; stored XSS:
re-view as the victim role). Flaky or one-time behaviour stays suspected
with "not reproducible" noted — that is a result, not a failure to hide.

## OOB proof (blind classes)

Blind SSRF, blind SQLi-by-time, and blind command cases need an external
witness you control:

- One unique token per probe (never reuse across findings).
- Record token → request → callback (time, source, type DNS/HTTP) mapping
  in the journal at probe time, not from memory later.
- Include a control token that was never sent; if the control also fires,
  your receiver is noisy and the proof is void.

## Reproducible PoC shape (in the finding)

1. Preconditions (accounts/roles created for the test, feature path).
2. Numbered steps, each matching a saved artifact. Exact method, path,
   parameters, and role per step; secrets redacted, structure intact.
3. Expected (secure) vs observed (vulnerable) outcome per step.
4. Impact paragraph in business terms: who, what data/action, what changes.

If step text and artifacts disagree, the finding is not ready.

## CVSS 3.1 discipline

- Medium and above: record the vector, not just a word. Compute the score
  from the vector; never copy a scanner's score.
- Justify Scope/Privileges/User-Interaction from observed roles. `PR:N`
  requires an unauthenticated proof; `UI:R` requires a victim action you
  actually modelled.
- Severity sanity: info→critical leaps need impact proof at the higher
  level (data class, role, reachability). Missing headers and banners cap
  at low/info unless chained into a proven path.
- A chain's combined severity is a candidate for reviewer judgement
  (`tutrex findings chains`), never an automatic upgrade of its nodes.

## False-positive traps by claim

| Claim | Cheap version that is NOT a finding | What makes it real |
| --- | --- | --- |
| XSS | Marker reflected anywhere | Execution in victim context / DOM sink |
| SQLi | SQL-ish error page | Condition-tracking differential |
| IDOR | Sequential/guessable ids | Foreign test object's private data via wrong role |
| SSRF | Server fetches a URL | Token-correlated OOB callback + control silence |
| CORS | `Access-Control-Allow-Origin: *` | Credentialed cross-origin read of private data |
| Open redirect | `next=` parameter exists | Victim-role navigation to attacker site in a login/trust flow |
| Takeover | Dangling-looking CNAME | Service actually claimable in a test tenant you control |
| Race condition | Parallel requests sent | Persisted double-spend/state on test objects at tiny counts |

## Gate readiness checklist (before `findings validate`)

- [ ] Scope check passes for the affected asset today (not last week).
- [ ] Baseline + injected artifacts exist on disk, refs resolve, redacted.
- [ ] Differential stated in one sentence; proof repeated once.
- [ ] Dedupe fingerprint checked (host+class+endpoint+param+payload-family).
- [ ] Impact is business-shaped; severity rationale names data/role/reach.
- [ ] Root cause hypothesised from evidence, labelled as inference if unsure.
- [ ] Remediation is specific (validation point, encoding context, ownership
      check location), not "sanitise input".
- [ ] No real-user data, no dumped records, no secrets in any artifact.
