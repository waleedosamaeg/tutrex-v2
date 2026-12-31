#!/bin/sh
# TUTREX per-user installer (Linux/macOS). No administrator rights required.
# PATH / shell rc is modified only if you explicitly answer yes below.
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

if [ ! -x "$SCRIPT_DIR/runtime/node" ]; then
  echo "ERROR: bundled runtime not found or not executable next to this installer." >&2
  echo "Extract the full release archive first, preserving file permissions (use tar)." >&2
  exit 1
fi
if [ ! -f "$SCRIPT_DIR/app/dist/cli.js" ]; then
  echo "ERROR: TUTREX application files not found next to this installer." >&2
  exit 1
fi

# Mirror src/paths.ts installRoot() exactly.
if [ -n "${TUTREX_INSTALL_ROOT:-}" ]; then
  INSTALL_ROOT="$TUTREX_INSTALL_ROOT"
elif [ -n "${TUTREX_HOME:-}" ]; then
  INSTALL_ROOT="$TUTREX_HOME/install"
else
  case "$(uname -s)" in
    Darwin) INSTALL_ROOT="$HOME/Library/Application Support/TUTREX/install" ;;
    *)      INSTALL_ROOT="${XDG_DATA_HOME:-$HOME/.local/share}/tutrex/install" ;;
  esac
fi

echo "TUTREX will be installed per-user at:"
echo "  $INSTALL_ROOT"
echo "No administrator privileges are required. Your projects and global Skills library are not touched."
printf "Install now? [y/N]: "
read -r INSTALL_CHOICE || INSTALL_CHOICE=""
case "$INSTALL_CHOICE" in
  y|Y|yes|YES) ;;
  *) echo "Installation cancelled. Nothing was changed."; exit 0 ;;
esac

printf "Add \"%s/bin\" to your shell PATH (modifies your shell rc with a backup)? [y/N]: " "$INSTALL_ROOT"
read -r PATH_CHOICE || PATH_CHOICE=""
EXTRA_ARGS=""
case "$PATH_CHOICE" in
  y|Y|yes|YES) EXTRA_ARGS="--modify-path --approve" ;;
esac

# shellcheck disable=SC2086
if ! "$SCRIPT_DIR/runtime/node" "$SCRIPT_DIR/app/dist/cli.js" self-install --source "$SCRIPT_DIR" $EXTRA_ARGS; then
  echo "Installation FAILED. Your previous installation (if any) was preserved." >&2
  exit 1
fi

echo ""
echo "Verifying installation..."
"$INSTALL_ROOT/bin/tutrex" --version || {
  echo "Verification failed. Previous version preserved - see docs/INSTALLATION.md troubleshooting." >&2
  exit 1
}

echo ""
echo "TUTREX installed successfully."
echo "Next steps:"
echo "  tutrex doctor"
echo "  tutrex init my-first-project"
echo "  cd my-first-project"
echo "  opencode"
