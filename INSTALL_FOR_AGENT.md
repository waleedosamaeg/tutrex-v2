# INSTALL_FOR_AGENT.md — installing TUTREX with any AI harness

This guide is for **any** AI agent (OpenCode, Claude Code, Codex, or another
harness with local command access) asked by the user to install TUTREX on
their machine. It assumes no particular harness is installed. TUTREX itself
must never require a specific harness, model, or API key.

## 0. Ground rules (read first)

- Never install or change anything system-wide without explicit user approval
  for that specific action. Per-user installs need no admin rights.
- Never execute downloaded scripts (`curl | sh`), never bypass OS security
  policies (e.g. PowerShell execution policy), never use `sudo`/elevation
  silently.
- Verify downloads: release archives carry SHA-256 checksums; Node.js
  binaries inside them were verified upstream at build time (see
  `RELEASE-MANIFEST.json` in the archive).
- TUTREX and OpenCode are separate products. TUTREX installs and works
  **without** OpenCode. Installing OpenCode is a separate, approval-gated
  step — never a side effect of installing TUTREX.
- Optional security tools (nmap, subfinder, …) are **not** part of this
  installation. They are installed later, per project, through
  `tutrex tools install` with approval.

## 1. Identify the machine

Determine: OS (Windows/Linux/macOS), architecture (x64/ARM64), shell
(PowerShell/CMD/bash/zsh), and whether this is WSL/Kali/a VM.

- Windows: `$env:PROCESSOR_ARCHITECTURE`, also note whether `.ps1` shims are
  blocked (Restricted/AllSigned execution policy). If blocked, use `.cmd`
  shims (`npm.cmd`, `opencode.cmd`, `tutrex.cmd`) — do **not** weaken the
  global execution policy.
- Linux/macOS: `uname -s -m`, `echo $SHELL`, `cat /etc/os-release` if present.

Check what already exists (do not assume): `node --version`, `npm --version`
(or `.cmd` variants on Windows), `git --version`, `opencode --version`,
`tutrex --version`. Missing prerequisites are normal — that is expected on a
clean machine and is handled by Method A below.

## 2. Choose the method (explain the choice to the user)

### Method A — ready-to-use release archive (preferred for normal users)

Needs **no** preinstalled Node.js, npm, or Git.

1. Go to the TUTREX GitHub Releases page (or the release location the user
   gave you). Download the archive matching OS + architecture from
   `docs/PLATFORM_SUPPORT.md`'s advertised list — **only** advertised
   platforms. If yours is not advertised, say so and fall back to Method B.
2. Verify the archive against the release `SHA256SUMS` file before use.
   On mismatch: stop, tell the user, do not proceed.
3. Extract the archive fully (preserve permissions on Linux/macOS).
4. Run the bundled per-user installer from the extracted folder:
   - Windows: `install.cmd` (answers prompts; PATH change is opt-in)
   - Linux/macOS: `./install.sh`
   These cannot run before extraction directly from a browser download folder
   without extracting first — extraction is required.
5. Verify: `tutrex --version`, then `tutrex doctor`.
6. Ask the user before any PATH/shell-rc change if the installer prompt was
   declined; explain the one-line manual alternative from `docs/INSTALLATION.md`.

### Method B — manual developer installation

Use when the user wants to build from source or no release exists for their
platform.

1. Prerequisites (install from official sources, with approval each time):
   Node.js ≥ 22.14.0 (official LTS from https://nodejs.org — the bundled
   release pin is documented in `runtime-pin.json`), npm (bundled with Node),
   Git (https://git-scm.com).
2. Clone/copy this repository, then:
   - `npm install`
   - `npm run build`
   - `npm test` (full suite; report real results)
   - `npm link` (optional; puts `tutrex` on PATH) or run `node dist/cli.js`
3. Verify: `tutrex --version` (or `node dist/cli.js --version`), `tutrex doctor`.

### Method C — you (the agent) are the installer

Follow Method A if a fitting release exists, else Method B. In both cases:
explain missing dependencies first, get approval for each system-level
change (installing Node/Git/OpenCode, PATH edits, shell rc edits), act,
then verify with `tutrex doctor` and report exact results and next steps.

## 3. OpenCode (optional, separate)

If OpenCode is missing, explain it is the primary harness but not required
for TUTREX installation. Offer its official installation documentation
(https://opencode.ai/docs/) and install it only with explicit approval as a
separate operation. Never modify the user's existing OpenCode configuration
unexpectedly; TUTREX workspaces add only project-local config.

## 4. Verify and hand off

Run and report:

```bash
tutrex --version
tutrex doctor
tutrex init my-first-project
cd my-first-project
opencode   # if installed
```

Inside OpenCode, suggest `/status`, `/next`, `/resume`. Remind the user:
Learning Mode is OFF by default (`tutrex init --learning` or `/learning-on`
to enable), and authorization/scope in `.tutrex/scope.yaml` must be set
before any active testing. Only test systems the user owns or is authorized
to test.

## 5. Troubleshooting pointers

- PowerShell blocks `.ps1`: use `.cmd` shims; see `docs/INSTALLATION.md`.
- `tutrex` not found after install: PATH was not modified (by design) — add
  the printed bin directory to the *user* PATH or open a new terminal.
- Architecture mismatch: pick the archive for your actual architecture from
  `docs/PLATFORM_SUPPORT.md`; unadvertised platforms are unsupported until
  their CI builds pass.
- Everything else: `tutrex doctor` output plus `docs/INSTALLATION.md`.
