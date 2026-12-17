#!/usr/bin/env bash
# Prints the server's .env file from the settings in GitHub (Settings -> Environments -> test).
# The deploy workflow runs it. It stops with the NAME of a setting that's missing or can't be right; it never
# shows a value.
set -euo pipefail

SETTINGS=(ANTHROPIC_API_KEY MODEL PORT AUTH_USERNAME AUTH_PASSWORD AUTH_NAME SESSION_SECRET
  POSTGRES_DB POSTGRES_USER POSTGRES_PASSWORD DATABASE_URL)

ok=true
problem() { echo "::error::$1" >&2; ok=false; }

declare -A value
for name in "${SETTINGS[@]}"; do
  v="${!name:-}"
  while [[ "$v" == *[$'\r\n'] ]]; do v="${v%?}"; done # a line break copied along at the end
  value[$name]="$v"
  if [ -z "$v" ]; then
    problem "$name is empty. Add it in GitHub: Settings -> Environments -> test."
  elif [[ "$v" == *[$'\r\n']* || "$v" == *"'"* || "$v" == *\\* ]]; then
    problem "$name has a line break, a ' or a \\ in it, which a .env file can't hold safely. Choose another value."
  fi
done
$ok || exit 1

expected="postgres://${value[POSTGRES_USER]}:${value[POSTGRES_PASSWORD]}@localhost:5432/${value[POSTGRES_DB]}"
[ "${value[DATABASE_URL]}" = "$expected" ] ||
  problem "DATABASE_URL doesn't match the POSTGRES_ settings. It must be postgres://POSTGRES_USER:POSTGRES_PASSWORD@localhost:5432/POSTGRES_DB with the real values filled in."
$ok || exit 1

echo "# Written by the GitHub deploy. Change the settings in GitHub, not here: the next deploy overwrites this file."
# Single quotes: Node and Docker both read the value exactly as it is, also with # or \$ in it.
for name in "${SETTINGS[@]}"; do printf "%s='%s'\n" "$name" "${value[$name]}"; done
