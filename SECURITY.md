# Security Policy

## Reporting a vulnerability

Please report suspected vulnerabilities in TUTREX itself (CLI, installers,
generated workspaces, packaging) privately to the maintainers — ideally by
opening a GitHub Security Advisory on the repository, or by email to the
address in the repository profile. Include reproduction steps, affected
versions/platforms, and impact. Do not publish exploit details before a fix
is available, and do not test against systems you do not own.

## Safe use

- TUTREX is a workspace manager for **authorized** security testing. Only
  assess systems you own or have explicit written permission to test.
- Workspaces start with authorization `pending` and an empty scope by
  design: nothing is authorized until a human records it in
  `.tutrex/scope.yaml`.
- Secrets are redacted from journals/findings/reports by the CLI, raw
  evidence is git-ignored by default, and everything is stored locally.
  Never commit `.tutrex/coordination/`, raw evidence, or `.env` files.
- Tool installation is approval-gated and checksum/signature-aware; TUTREX
  never executes downloaded scripts and never installs silently.
- The optional OpenCode plugin is best-effort only; disabling it does not
  affect memory correctness.

## Supported versions

Only the latest release receives security fixes. Please upgrade via
`tutrex update apply` (checksum-verified, reversible) rather than copying
files by hand.
