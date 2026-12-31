# Dependency Management

TUTREX has **two completely separate** dependency systems. Conflating them
causes silent installs and broken machines; they are never mixed.

## 1. TUTREX product installation (this document's first half is in INSTALLATION.md)

- Delivered as release archives with a bundled, pinned Node.js runtime.
- Per-user, no admin by default, PATH changes opt-in.
- `tutrex update apply` is checksum-verified, staged, smoke-tested, atomic,
  and reversible (`tutrex update --rollback`). Previous versions are kept.
- Events are recorded in the per-user `installation.json` history.
- Updating TUTREX never updates OpenCode or security tools, and vice versa.

## 2. Optional third-party tools (project workflows)

Tools like `nmap` or `subfinder` are installed **only** when a project
workflow needs them, only from trusted sources, and only with your explicit
approval of the exact action.

### Registry

Each definition carries: id, name, description, purpose, official URL and
release source, supported OS/architectures, detection + version commands,
install methods (package-manager argv arrays or guidance), verification
command, privilege requirements, dependencies, license, checksum metadata
where available, update policy, and uninstall information. Runtime status
(found/version/path/source/`tutrexInstalled`) is tracked per project in the
coordination store; definitions live in `.tutrex/tool-registry.yaml`
(built-in catalog merged automatically; your custom entries are appended
with backups).

### Workflow (no silent installs, ever)

```bash
tutrex tools list
tutrex tools check [id]        # detect + verify, record status
tutrex tools install <id>      # shows exact argv + source + privileges, asks approval
tutrex tools verify <id>       # exists → version → harmless local check
tutrex tools update <id>       # only TUTREX-registered tools (--force for user tools)
tutrex tools remove <id>       # only TUTREX-registered tools (--force + approval otherwise)
tutrex tools add <file.yaml>   # register your own tool definition
```

Rules enforced by the CLI:

- Approval prompt shows the exact argv (executed without a shell), the
  official source, and privilege needs. Declining records the decline and
  the workflow branches to an alternative or a blocked state — it never
  installs anyway.
- Privilege-requiring installs are never silently `sudo`ed: the exact
  command is printed for you to run elevated, or re-run with `--sudo`
  after approval. (Agent shell rules also hard-deny direct `sudo`.)
- After install: executable exists → version detected → verification
  command passes → status, source, path, and event are recorded. Failure at
  any step is recorded as failed; the capability is **not** treated as
  available.
- Guidance-only methods (e.g. OpenCode, Subfinder on some platforms) print
  official instructions and execute nothing.
- TUTREX will not remove or update tools it did not install and register
  without explicit authorization (`--force`).

### Trusted sources

Official project releases, official package registries, and OS package
managers only — with checksums/signatures where available. Downloaded
scripts are never executed by TUTREX, and registry entries must use argv
arrays (validated on `tools add`), never shell strings.

## OpenCode as a dependency

- Detected independently by `tutrex doctor` / `tutrex opencode check`
  (presence, path, version).
- Missing OpenCode never blocks TUTREX installation or `init`; doctor
  prints the official documentation path.
- Installing/updating OpenCode is a separate approval-gated operation via
  its official docs (`tutrex opencode install-guide`). Existing OpenCode
  configuration is never modified unexpectedly.
