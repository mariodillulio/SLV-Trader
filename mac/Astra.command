#!/bin/bash
# Desktop entry point for macOS, compatible with Apple's bundled Bash 3.2.
set -u
umask 077
fail() {
  printf '\n%s\n' "$1" >&2
  if [ -t 0 ]; then read -r -p "Press Return to close. " _ || true; fi
  exit 1
}

project="${ASTRA_INSTALL_ROOT:-$HOME}/Documents/Codex/SLV-Trader-Astra"
cd -P "$project" || fail "Cannot find Astra. Run Install-Astra.command first."
export HOST=127.0.0.1 PORT=8798 SLV_TERMINAL_NO_SERVER=0
for file in .env local_app/data/state.local.json slv-terminal.log; do
  if [ -L "$file" ] || { [ -e "$file" ] && [ ! -f "$file" ]; }; then
    fail "Astra requires a regular file at $file. No changes made."
  fi
done

node_bin=""
for candidate in /Applications/Codex.app/Contents/Resources/node "$(command -v node || true)" /opt/homebrew/bin/node /usr/local/bin/node; do
  if [ -x "$candidate" ] && "$candidate" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' 2>/dev/null; then
    node_bin="$candidate"
    break
  fi
done
[ -n "$node_bin" ] || fail "Astra needs Node.js 22 or newer. Update Codex or install Node.js from nodejs.org."

version="$("$node_bin" -p "require('./package.json').version")" || fail "Check your Astra installation."
echo "Starting SLV Command Center Astra V$version..."
echo "Project: $project"
echo "Using Node: $node_bin"
echo "Dashboard: http://$HOST:$PORT"
echo "Log file: $project/slv-terminal.log"
echo "Running offline checks..."
if ! "$node_bin" --check local_app/server.mjs || ! "$node_bin" --test local_app/*.test.mjs >/dev/null; then
  fail "Astra failed the offline checks. No server was started."
fi

"$node_bin" --import ./mac/start-astra.mjs local_app/server.mjs 2>&1 | tee -a slv-terminal.log
status=${PIPESTATUS[0]}
if [ "$status" -ne 0 ] && [ "$status" -ne 130 ]; then
  fail "Astra stopped. Review the message above before relaunching."
fi
