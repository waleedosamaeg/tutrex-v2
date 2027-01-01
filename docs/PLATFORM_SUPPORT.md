# Platform Support

A platform is **advertised** only after its release archive has been built
by CI (or locally, where noted) and passed the bundled-runtime smoke test
(`--version`, `doctor`, `init`, `status`) with the system Node.js removed
from PATH. Anything not listed as advertised is unsupported — do not claim
it works.

## Advertised platforms

Evidence base: the v1.0.0 CI run below. Later releases must re-verify
their own archives in CI before any platform is (re-)advertised for that
release; this table records the platforms proven by that run, not a
blanket claim about every future/unreleased build.

CI run [52974095830](https://github.com/waleedosamaeg/tutrex-v2/actions/runs/52974095830)
(commit `5319629`, 2026-12-31): all 6 test jobs (Windows/Linux/macOS ×
Node 22/26) and all 4 package jobs (build archive + clean-runtime smoke
with system Node removed from PATH) passed.

| Target | Status | Evidence |
| --- | --- | --- |
| Windows x64 | **Advertised** | CI package+smoke PASS (run above); also built locally with bundled Node 26.15.1 (upstream SHA-256 + GPG verified); Method A `install.cmd` verified end-to-end on a development machine (Windows, PowerShell Restricted policy), and by the user on Windows. |
| Linux x64 | **Advertised** | CI package+smoke PASS on `ubuntu-latest` (run above). |
| Linux ARM64 | **Advertised** | CI package+smoke PASS on `ubuntu-24.04-arm` (run above). |
| macOS ARM64 | **Advertised** | CI package+smoke PASS on `macos-latest` (run above). |

## Not supported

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
  passes on 22.x and 26.x across Windows/Linux/macOS CI runners
  (6/6 test jobs in run 52974095830).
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
- Linux/macOS CI runners exercise bash paths for build/test/smoke; macOS
  `zsh` interactive use remains unverified beyond CI (no interactive shell
  testing), and bare-metal (non-CI) installs remain unverified everywhere.
