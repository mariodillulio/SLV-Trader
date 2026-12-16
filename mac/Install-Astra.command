#!/bin/bash
# Install a separate copy. Never edit V2 or run code from its settings.
set -eu
umask 077
fail() {
  printf '\n%s\n' "$1" >&2
  if [ -t 0 ]; then read -r -p "Press Return to close. " _ || true; fi
  exit 1
}

cd -P "$(dirname "$0")" || fail "Cannot open the installer folder."
if [ -f app/local_app/server.mjs ]; then
  cd app
elif [ -f ../local_app/server.mjs ] && [ -f ../mac/Astra.command ]; then
  cd ..
else
  fail "Extract the whole ZIP first. Keep Install-Astra.command beside the app folder."
fi

base="$HOME/Documents/Codex"
old="$base/SLV-Trader-V2"
project="$base/SLV-Trader-Astra"
shortcut="$HOME/Desktop/Astra.command"
printf 'Installing SLV Command Center Astra in %s\n' "$project"
mkdir -p "$base" "$HOME/Desktop" || fail "Astra needs access to Documents and Desktop."
if [ -L "$shortcut" ] || [ -e "$shortcut" ]; then
  [ ! -L "$shortcut" ] && [ -f "$shortcut" ] && cmp -s mac/Astra.command "$shortcut" ||
    fail "Desktop/Astra.command already exists and differs. Move it aside before trying again."
fi

files=(package.json local_app/*.mjs local_app/data/state.json local_app/public/index.html
       providers/metalPriceProvider.js mac/Astra.command mac/start-astra.mjs)
for file in "${files[@]}"; do
  [ -f "$file" ] && [ ! -L "$file" ] || fail "Incomplete installation package. Check $file."
done
if [ -e "$project" ] || [ -L "$project" ]; then
  [ -d "$project" ] && [ ! -L "$project" ] || fail "The Astra installation path is in use."
  for file in "${files[@]}"; do
    [ -f "$project/$file" ] && [ ! -L "$project/$file" ] && cmp -s "$file" "$project/$file" ||
      fail "The Astra project already exists and differs. Move that folder aside before reinstalling. Your data is unchanged."
  done
  echo "Astra is already installed. Keeping your settings and history."
else
  stage="$(mktemp -d "$base/.Astra-install.XXXXXXXX")" || fail "Cannot stage Astra in Documents/Codex."
  trap 'if [ -n "$stage" ] && [ -d "$stage" ]; then rm -rf "$stage"; fi' EXIT
  mkdir -p "$stage"/{local_app/data,local_app/public,providers,mac}
  for file in "${files[@]}"; do
    cp "$file" "$stage/$file" || fail "Could not install $file."
  done
  if [ -d "$old" ]; then
    [ -r "$old" ] && [ -x "$old" ] || fail "Cannot read your V2 folder. Check Terminal access to Documents."
    for file in .env local_app/data/state.local.json; do
      [ ! -L "$old/$file" ] || fail "The V2 settings file $file is a link. No settings copied."
      if [ -e "$old/$file" ]; then
        [ -f "$old/$file" ] && cp "$old/$file" "$stage/$file" && chmod 600 "$stage/$file" ||
          fail "Cannot copy V2 $file. The original is unchanged."
        echo "Copied local V2 $file privately."
      fi
    done
  fi
  mv -n "$stage" "$project" && [ ! -e "$stage" ] || fail "Could not finish installing Astra."
  stage=""
fi

if [ ! -e "$shortcut" ]; then
  cp -n mac/Astra.command "$shortcut" || fail "Cannot copy the launcher to your Desktop."
fi
[ ! -L "$shortcut" ] && cmp -s mac/Astra.command "$shortcut" && chmod 700 "$shortcut" ||
  fail "Cannot create the Desktop launcher. Check Terminal access to Desktop."
echo "Installed. Next time double-click Astra.command on your Desktop."
exec "$shortcut"
