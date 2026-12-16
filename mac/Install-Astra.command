#!/bin/bash
# Install or update the separate Astra project. V2 remains untouched.
set -eu
umask 077
fail() {
  printf '\n%s\n' "$1" >&2
  if [ -t 0 ]; then read -r -p "Press Return to close. " _ || true; fi
  exit 1
}

cd -P "$(dirname "$0")" || fail "Cannot open the installer folder."
if [ -f app/mac/install-astra.mjs ]; then
  cd app
elif [ -f ../mac/install-astra.mjs ]; then
  cd ..
else
  fail "Extract the entire ZIP. Keep Install-Astra.command beside the app folder."
fi

node_bin=""
for candidate in /Applications/Codex.app/Contents/Resources/node "$(command -v node || true)" /opt/homebrew/bin/node /usr/local/bin/node; do
  if [ -x "$candidate" ] && "$candidate" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' 2>/dev/null; then
    node_bin="$candidate"
    break
  fi
done
[ -n "$node_bin" ] || fail "Astra needs Node.js 22 or newer. Update Codex or install Node.js from nodejs.org."
"$node_bin" mac/install-astra.mjs || fail "Installation stopped. Review the message above."
exec "${ASTRA_INSTALL_ROOT:-$HOME}/Desktop/Astra.command"
