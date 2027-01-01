# Installation

TUTREX has three supported installation methods. The release archive is the
zero-prerequisite path for normal users; manual and AI-assisted paths serve
developers and agent-guided installs. Installing TUTREX, installing OpenCode,
and installing optional security tools are **separate operations** with
separate approvals — TUTREX never conflates them.

## Method A — ready-to-use GitHub Release (no Node.js/npm/Git required)

1. Open the TUTREX GitHub Releases page and download the archive for your
   OS/architecture from the **advertised** list in `PLATFORM_SUPPORT.md`,
   plus `SHA256SUMS`.
2. Verify the checksum:
   - Windows (PowerShell): `(Get-FileHash .\tutrex-<version>-windows-x64.zip -Algorithm SHA256).Hash`
     (use the exact archive filename from the release you downloaded)
   - Linux/macOS: `sha256sum -c SHA256SUMS`
   Compare with the `SHA256SUMS` line for your archive. A mismatch means the
   download is corrupted or tampered with — stop and re-download.
3. Extract the archive **fully** (archives contain `app/`, `runtime/`,
   `install.cmd`/`install.sh`, `VERSION`, `RELEASE-MANIFEST.json`).
4. Run the installer from the extracted folder:
   - Windows: `install.cmd`
   - Linux/macOS: `./install.sh`
   Installation is per-user (no administrator rights): Windows
   `%LOCALAPPDATA%\TUTREX\install`, Linux `~/.local/share/tutrex/install`
   (or `$XDG_DATA_HOME/tutrex/install`), macOS
   `~/Library/Application Support/TUTREX/install`. Override with
   `TUTREX_INSTALL_ROOT` or `TUTREX_HOME` if needed.
   The installer asks before modifying PATH (Windows user PATH / shell rc
   with backup). Declining is fine — it prints the manual instruction.
5. Open a **new** terminal and verify:

   ```bash
   tutrex --version
   tutrex doctor
   tutrex init my-first-project
   cd my-first-project
   opencode   # if OpenCode is installed
   ```

The bundled runtime is the pinned official Node.js from `runtime-pin.json`
(26.15.1 LTS at the v1.0.0 evidence run; always read the current pin from
that file), checksum-verified at build time. The archive also
carries `RELEASE-MANIFEST.json` with the upstream Node checksum and the
signature-verification outcome for that build.

### Updating and rolling back

```bash
tutrex update check --repo <owner/repo>     # see if a release exists
tutrex update apply --from-file <archive> --approve   # checksum-verified
tutrex update --rollback                    # back to the previous version
```

Updates stage the new version beside the old one, smoke-test it, and only
then repoint the launcher. The previous version is kept until you remove it.
`tutrex uninstall --approve` removes only the TUTREX installation root —
projects, the global Skills library, and OpenCode config are preserved.

## Method B — manual developer installation

Prerequisites (from official sources; install each with your approval):

- **Node.js ≥ 22.14.0** (minimum tested development runtime; the bundled
  release pin is 26.15.1 LTS). Newer LTS versions are fine for development.
- npm (bundled with Node.js).
- Git (optional, for cloning/versioning workspaces).

```bash
git clone <repository-url> tutrex && cd tutrex
npm install
npm run build
npm test
npm link            # optional: puts `tutrex` on PATH
# or without linking:
node dist/cli.js --help
```

Notes:

- On Windows with a Restricted PowerShell execution policy, `.ps1` shims
  (`npm.ps1`) are blocked. Use `npm.cmd`, `opencode.cmd`, and `tutrex.cmd`.
  Do not weaken the global execution policy for TUTREX.
- Development dependencies are only TypeScript + Node types; the single
  runtime dependency is `yaml` (fetched by `npm install`, bundled in
  release archives).

## Method C — AI-assisted installation

Any AI agent with local command access can follow **`INSTALL_FOR_AGENT.md`**
in the repository root: identify the host, check prerequisites, choose
Method A or B, ask approval before system-level changes, install, verify
with `tutrex doctor`, and hand off exact next steps. It is
harness-neutral and does not assume OpenCode (or any agent) is installed.

## OpenCode (separate, optional for TUTREX itself)

TUTREX installs and initializes workspaces without OpenCode. `tutrex doctor`
reports whether OpenCode is present and its version. To install OpenCode,
follow its official documentation (https://opencode.ai/docs/) — as its own
approval-gated operation. TUTREX never modifies your existing OpenCode
configuration; workspaces contain only project-local `opencode.jsonc` and
`.opencode/` content.

## Troubleshooting

- **`tutrex` not found after install:** PATH modification was declined or
  the terminal predates the change. Add the printed `bin` directory to your
  *user* PATH, or open a new terminal. `tutrex doctor` (run via the full
  launcher path) shows the install root.
- **PowerShell blocks scripts:** you are likely hitting `.ps1` shims. Use
  the `.cmd` equivalents. If you must run your own scripts, a per-process
  override for your own commands is your decision; TUTREX itself never
  needs it.
- **Checksum mismatch:** re-download; never install an unverified archive.
  `tutrex update apply` refuses unverified archives by default.
- **Wrong architecture error:** pick the archive matching your CPU from
  `PLATFORM_SUPPORT.md`. Unadvertised platforms are unsupported.
- **Old terminal/node mixing:** release launchers always invoke the bundled
  runtime, never a system Node.js — `tutrex doctor` shows which is running.

## Clean-machine testing honesty

Release archives are smoke-tested in CI with the system `node` removed from
PATH (clean-runtime simulation) and labeled as such. A platform is listed as
advertised only after its own CI package + smoke run passes.
