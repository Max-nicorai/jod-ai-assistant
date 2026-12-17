#!/usr/bin/env bash
# PUT THE CODE IN THIS FOLDER LIVE. Runs on the server; the GitHub workflow starts it after fetching the new code.
#
# The books, uploads and models (server/sources, uploads, models, data) are in this folder but not in git:
# nothing here may delete them. So never "git clean", never a fresh clone, and never "docker compose down -v"
# (that deletes the database).
set -euo pipefail

NEW_ENV="$HOME/jod.env.new" # the settings the workflow just sent
BACKUPS="$HOME/jod-backups"
KEEP_BACKUPS=5
WAIT_FOR_BOOKS_MINUTES="${WAIT_FOR_BOOKS_MINUTES:-10}"

say() { printf '\n== %s\n' "$*"; }
stop() { printf '\nSTOPPED: %s\n' "$*" >&2; exit 1; }
setting() { sed -n "s/^$2='\(.*\)'\$/\1/p" "$1"; }
sql() { docker compose exec -T db sh -c 'psql -qAt -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<<"$1"; }

main() { # one function, so a deploy that changes this file doesn't change the script while it runs
  cd "$(dirname "${BASH_SOURCE[0]}")/.."

  say "Settings"
  if [ -f "$NEW_ENV" ]; then
    # PostgreSQL keeps the password from its very first start: a new one here would only lock the app out.
    if [ -f .env ] && [ "$(setting .env POSTGRES_PASSWORD)" != "$(setting "$NEW_ENV" POSTGRES_PASSWORD)" ]; then
      rm -f "$NEW_ENV"
      stop "POSTGRES_PASSWORD in GitHub isn't the one this database was made with. Put the old one back. The running app wasn't touched."
    fi
    chmod 600 "$NEW_ENV"
    mv "$NEW_ENV" .env
  fi
  [ -f .env ] || stop "there's no .env file yet. Deploy from GitHub, which sends it."
  echo "OK"

  say "Database"
  docker compose up -d --wait

  local has_tables
  has_tables="$(sql "SELECT to_regclass('documents') IS NOT NULL")" # no on the very first deploy
  if [ "$has_tables" = t ]; then
    say "Backup of the database"
    install -d -m 700 "$BACKUPS"
    local file
    file="$BACKUPS/$(date -u +%Y-%m-%d-%H%M%S).sql.gz"
    (umask 077 && docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' | gzip >"$file.part")
    mv "$file.part" "$file"
    ls -1t "$BACKUPS"/*.sql.gz | tail -n +$((KEEP_BACKUPS + 1)) | xargs -r rm --
    echo "$file ($(du -h "$file" | cut -f1))"

    # A restart interrupts a book that's being read. A book that failed looks the same here, so don't wait forever:
    # an interrupted one carries on by itself after the restart.
    local waited=0 busy="SELECT count(*) FROM documents WHERE added_at IS NOT NULL AND indexed_at IS NULL AND removed_at IS NULL"
    while [ "$(sql "$busy")" != 0 ] && systemctl is-active --quiet jod; do
      [ "$waited" -gt 0 ] || say "A book is being read: waiting up to $WAIT_FOR_BOOKS_MINUTES minutes for it"
      [ "$waited" -lt $((WAIT_FOR_BOOKS_MINUTES * 60)) ] || { echo "Still not done: going on. It carries on after the restart."; break; }
      sleep 10
      waited=$((waited + 10))
    done
  fi

  say "Packages"
  npm ci --no-audit --no-fund

  say "Build"
  npm run build

  say "Restart"
  sudo systemctl restart jod
  check
}

# The app answers, and it reached the database (its tables are updated on start).
check() {
  local log run try
  run="$(systemctl show -p InvocationID --value jod)"
  for try in $(seq 1 30); do
    sleep 2
    log="$(sudo journalctl --no-pager -o cat "_SYSTEMD_INVOCATION_ID=$run")"
    if grep -q 'Database unavailable' <<<"$log"; then break; fi
    if grep -q 'Database: connected' <<<"$log" &&
      curl -fsS -o /dev/null "http://localhost:$(setting .env PORT)/" &&
      curl -fsS "http://localhost:$(setting .env PORT)/api/auth/me" | grep -q '"user"'; then
      say "LIVE: $(git log -1 --format='%h %s')"
      return
    fi
  done
  sudo journalctl -u jod --no-pager -o cat -n 40 >&2
  stop "the app didn't start properly. Its last messages are above."
}

main "$@"
exit
