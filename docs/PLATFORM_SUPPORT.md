# Platform Support

A platform is **advertised** only after its release archive has been built
by CI (or locally, where noted) and passed the bundled-runtime smoke test
(`--version`, `doctor`, `init`, `status`) with the system Node.js removed
from PATH. Anything not listed as advertised is unsupported — do not claim
it works.

## Advertised at v1.0.0

| Target | Status | Evidence |
| --- | --- | --- |
| Windows x64 | **Advertised** | Archive built locally 2026-12-30 (bundled Node 26.15.1, upstream SHA-256 verified); clean-runtime smoke PASS; Method A `install.cmd` verified end-to-end on a development machine (Windows, PowerShell Restricted policy). |

## CI-configured, awaiting first green run (NOT yet advertised)

These targets have CI packaging jobs defined (`.github/workflows/ci.yml`)
but are **not advertised** until that CI run passes and this table is
updated with the run reference:

| Target | CI runner | Status |
| --- | --- | --- |
| Linux x64 | `ubuntu-latest` | configured; archive cross-builds with checksum+GPG-verified Linux Node binary, but not advertised until Linux CI smoke passes |
| Linux ARM64 | `ubuntu-24.04-arm` | configured, not yet verified |
| macOS ARM64 | `macos-latest` | configured, not yet verified |

## Not supported in v1

| Target | Reason |
| --- | --- |
| Windows ARM64 | No CI runner wired yet; do not use the x64 archive under emulation as a supported configuration. |
| macOS x64 | No CI runner wired yet. |
| Other OS/architectures | No build/test evidence. |

## Runtime versions

- **Bundled release runtime:** Node 26.15.1 LTS (“Lithium”), pinned in
  `runtime-pin.json`, verified by upstream SHA-256 at build time **and**
  GPG signature over `SHASUMS256.txt` (verified on the v1.0.0 Windows x64
  build via the Node signer key; legacy `nodejs.org/dist/KEYS` now returns
  404, so the packaging script falls back to fetching the signer key from
  keys.openpgp.org by the signature's embedded keyid and records the
  outcome per artifact in `release-manifest.json`).
- **Development runtime:** Node ≥ 22.14.0 (minimum). The full test suite
  passes on 22.14.0 and on the bundled 26.15.1 (Windows x64). CI tests
  22.x and 26.x on Windows/Linux/macOS runners.
- **OpenCode:** generated workspaces target the OpenCode V2 configuration
  schema (verified against the official docs for OpenCode 2.6.7).
  `tutrex doctor` reports the detected OpenCode version; TUTREX does not
  hard-require a specific OpenCode version to install or initialize.

## Simulation honesty

- WSL and Kali detection are unit-tested with injected environments
  (mocked). They are **not** claimed as real-machine verified until tested
  on real WSL/Kali systems.
- Clean-machine install tests are CI clean-runtime simulations (system Node
  removed from PATH), labeled as simulations — not bare-metal tests.
- Linux/macOS shells (bash/zsh) are handled by the same code paths as CI
  runners once those runs pass; until then they remain unverified claims.
