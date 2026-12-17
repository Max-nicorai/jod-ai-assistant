# Hosting the app on the test server

Address: https://jod-test.duckdns.org

```
Visitor -> Caddy (https) -> the app (Node, port 3000) -> PostgreSQL (Docker)
You push to main -> GitHub tests the code -> connects to the server -> builds -> restarts the app
```

| File | What it does |
|---|---|
| `deploy/setup-server.sh` | Prepares a new server. Run once, on the server |
| `.github/workflows/ci-cd.yml` | What GitHub does on every push: test, then (only on `main`) deploy |
| `deploy/write-env.sh` | Makes the server's `.env` from the settings in GitHub |
| `deploy/deploy.sh` | Runs on the server: database, backup, packages, build, restart, check |
| `deploy/known_hosts` | The server's public identity, so GitHub never sends the settings to a fake one |

## Set up (once)
1. **Server:** copy `deploy/setup-server.sh` to it and run `bash setup-server.sh`. Add the key it shows to GitHub
   (Settings -> Deploy keys, read-only) and run it again, until it says "The server is ready".
2. **GitHub:** Settings -> Environments -> `test`.
   - Secrets: `EC2_HOST`, `EC2_USER`, `EC2_SSH_KEY` (the whole `.pem` file), `ANTHROPIC_API_KEY`, `AUTH_USERNAME`, `AUTH_PASSWORD`,
     `SESSION_SECRET`, `POSTGRES_PASSWORD`, `DATABASE_URL` (`postgres://jod:<POSTGRES_PASSWORD>@localhost:5432/jod`)
   - Variables: `AUTH_NAME`, `MODEL`, `POSTGRES_DB`, `POSTGRES_USER`, `PORT`
   - No `'` and no `\` in any value.
3. **AWS:** security group `jod-test-sg` -> SSH (22) from `0.0.0.0/0`, because GitHub's computers have no fixed address. Only the key
   gets in; there's no password login.
4. **First deploy:** push to `main`, then watch it under the repository's Actions tab.
5. **Books:** log in, open Documents, and upload the PDFs. Then take a snapshot of the disk in AWS.

## Every day
- **Update the app:** push to `main`. The site is away for a moment while it restarts.
- **Change a setting:** change it in GitHub, then Actions -> Test and deploy -> Run workflow. Don't edit `.env` on the server: the next
  deploy overwrites it.
- **Go back to the version before:** `git revert <commit>` and push. This doesn't undo changes to the database's tables.

## Never
- `git clean`, deleting the folder or cloning it again on the server: the books and teachers' files are in it (not in git).
- `docker compose down -v`: deletes the database.
- Change `POSTGRES_PASSWORD`: PostgreSQL keeps the first one. (The deploy refuses a different one.)
- Put the `.pem` file or `.env` in git.

## When something is wrong (on the server)
| To see | Type |
|---|---|
| Is the app running? | `systemctl status jod` |
| Its latest messages | `journalctl -u jod -n 50` |
| The web address / https | `journalctl -u caddy -n 50` |
| The database | `cd ~/jod-ai-assistant && docker compose ps` |
| Backups (the last 5, made before each deploy) | `ls ~/jod-backups` |

The backups are on the same disk as the database: they help after a bad deploy, not when the server is lost. That's what the AWS
snapshot is for; it has to be taken again regularly.
