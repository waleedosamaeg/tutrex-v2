---
name: HTTP Traffic Analyzer
description: Analyze supplied or authorized HTTP traffic — requests, responses, sessions, headers, and API behaviour — with secrets redacted
---

# HTTP Traffic Analyzer

## When to use

Load this skill when the user provides HTTP traffic (HAR, request/response
pairs, proxy exports) or authorizes live HTTP interaction within scope, and
for API-centric assessment and hypothesis evidence gathering.

## Preconditions

- For live traffic: scope-manager authorization for the exact host, plus
  task/approval records. For supplied traffic: confirm it was lawfully
  obtained for this assessment and belongs to in-scope systems.
- Redaction ready: never persist raw Authorization/Cookie values.

## Workflow

1. Ingest supplied artifacts into `.tutrex/evidence/` (raw) and work from
   redacted summaries; the CLI journal redacts secrets automatically.
2. Describe each exchange structurally: method, route, parameters, status,
   headers of security relevance, session handling, redirects, caching,
   error shapes — separating observed facts from interpretation.
3. Map traffic to the Application Map (interfaces, roles, auth flows) and
   to hypotheses (`tutrex hypotheses create/update` with evidence refs).
4. For live checks: minimum safe requests, budgets consumed via
   `tutrex sessions budget consume`, timeouts set, stop on anomalies.
5. Capture the **baseline-vs-injected pair**: for every candidate, save the
   innocent request/response and the single-variable mutation side by side
   (including the role/session used, e.g. two test accounts for IDOR) and
   state the structural differential in one sentence. Blind classes need a
   unique OOB token per probe with a silent control token — see
   `bug-hunting-playbooks` references.
6. Record conclusions as observations/findings candidates — traffic alone
   rarely confirms a vulnerability; route candidates to the evidence gate.

## Expected outputs

- A structured traffic summary (endpoints, sessions, auth mechanics).
- Evidence-linked updates to Application Map and hypotheses.

## Error handling

- Malformed/unparseable captures → say what could not be parsed; do not guess.
- Secrets found in captures → redact before any persistence; warn the user.
- Out-of-scope hosts in a capture → analyze only the in-scope parts; flag the rest.

## Safety and scope considerations

Live requests only to authorized assets within budgets/rate limits. Never
replay credential-bearing traffic outside the approved task, never store
raw secrets, and never use traffic analysis to exceed the agreed scope.
