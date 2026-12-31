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
