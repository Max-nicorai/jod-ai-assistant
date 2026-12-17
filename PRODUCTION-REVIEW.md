# Production review: JOD AI Assistant (11 Dec 2026)

What has to change before real teachers use the app over the internet. Line numbers are in `server/src/` unless a path is given.
Tick items off as they are fixed.

## Already fixed during this review

- [x] **Attachments and "Another idea" were broken by the database move.** Two queries had `IN (1, 2)` instead of `$1, $2` (`files.js` getFiles, `library.js` entriesById). They now use `= ANY($1)`, and new tests cover them.
- [x] **`/api/ask` didn't check who owns an attached file.** It now accepts only this browser's own uploads, like follow-ups already did.

## A. Must fix before the pilot (blockers)

| # | Problem | What goes wrong | Fix |
|---|---|---|---|
| A1 | **The PDFs and uploads are files on one computer** (`sources/`, `uploads/`), not in git. *(Update: the excerpts, the list of books and the search index have moved into PostgreSQL, so only these files remain.)* | On a new server or after a redeploy, the book library is empty. The AI then answers **without JOD's books** and those answers are saved for reuse. Teachers' attached files vanish, so follow-ups on those conversations fail. | Host on **one** server with a persistent disk (or move uploads to cloud storage and the excerpts and vectors into PostgreSQL). Refuse to start, or fail the health check, when 0 excerpts are loaded. |
| A2 | **No spending limit** on the AI. | Nothing limits how often someone can ask, ask for another idea, edit or change a part. A script or a stolen cookie can spend the whole budget. Each new answer costs roughly $0.10–0.25 (estimated); follow-ups on conversations with big PDFs can cost $1–3. | Limits per teacher per hour or day. A daily budget checked against the `requests` table, plus a spend limit set in the Anthropic console. |
| A3 | **Closing the page doesn't stop the AI** (`sse.js:37`, `assistant.js:42`). | A teacher who reloads mid-answer pays twice; the first answer keeps going and is thrown away. | Stop the Claude request when the browser disconnects. |
| A4 | **Cut-off answers aren't detected** (`assistant.js:59`, no `stop_reason === "max_tokens"` check). | A half-written lesson is saved to the library and served to other teachers. | When the answer hits the length limit, show an error and don't save it for reuse. |
| A5 | **No length limit on new questions** (`/api/ask`; follow-ups and edits have 2,000 characters). | Very long questions or class details cost money and can push other content out of the prompt. | Same 2,000-character limit; cap the class-detail fields. |
| A6 | ✅ **Fixed** (`trust proxy` is on, with tests). **Login breaks behind a host's proxy** (no `app.set("trust proxy")`, `index.js:123`). | Every teacher looks like the same IP address, so 5 wrong passwords from **anyone** lock **everyone** out for 15 minutes. Cookies are also sent without the `Secure` flag. | `app.set("trust proxy", 1)` (the real number of proxies) and `secure: true` in production. |
| A7 | **Weak demo password** (the one in `.env` is 5 characters). | Easy to guess, and the account can delete books. | 16+ random characters in production. Real accounts later (C1). |
| A8 | **Any logged-in person can delete books and hide saved answers** (`/api/documents/*`, `/api/library/:id/hide`). | One mistake, or one stolen cookie, removes books for everyone. | An **admin** role for those routes. |
| A9 | **`/api/library` shows every teacher's questions and file ids** (`index.js:410`). | Any logged-in person can read everyone's questions. | Make it admin-only, and remove `files` and `comments` from it. |
| A10 | **No database backups** (`docker-compose.yml` is a development setup). | A broken disk or a mistaken `delete` loses all history and saved answers. | Managed PostgreSQL with daily backups, or at least a nightly `pg_dump` copied off the server. |
| A11 | **Missing settings only produce warnings** (`index.js` startup). | Without `SESSION_SECRET` everyone is logged out on each restart. Without `DATABASE_URL` or the API key the app starts but doesn't work. | In production, stop at startup when a required setting is missing. Run with `NODE_ENV=production`. |

## B. Should fix soon (first weeks of the pilot)

| # | Problem | Fix |
|---|---|---|
| B1 | **History leaks on a shared computer.** History belongs to the browser cookie (`jod_client`, 1 year) and logout doesn't clear it. The next teacher on a staff-room PC sees the last teacher's history. | Tie history to the logged-in user (C1); until then, clear `jod_client` on logout. |
| B2 | **Logout doesn't end the session on the server.** A copied cookie keeps working for 12 h. | Store sessions in the database so logout and "log out everywhere" work. |
| B3 | **No safe shutdown** (no SIGTERM handler). Every deploy cuts off answers that are still being written; they're paid for but not saved. | On shutdown, stop taking requests, let running answers finish (up to 60 s), close the database. |
| B4 | **No health check** for the host to see if the app is alive. | `/healthz` (running) and `/readyz` (database reachable, books loaded). |
| B5 | **No security headers** (CSP, HSTS, X-Frame-Options). | `helmet()` with a strict content security policy. |
| B6 | **Unhelpful error when the AI is busy.** Rate limit and overload errors show "Check the server log". | Show "The AI is busy, please try again in a minute". |
| B7 | **Database calls can hang forever** if PostgreSQL is unreachable (`db.js:84`, no connection timeout). | `connectionTimeoutMillis: 5000` and a statement timeout. |
| B8 | **A crafted or very large PDF can crash the server.** OCR renders pages on the main thread with no size cap, and the book is retried on every restart. | Cap page size, run OCR in a worker or separate process, and mark a book "failed" before retrying. Lower `MAX_DOC_MB`. |
| B9 | **No upload quota.** Anyone logged in can fill the disk, 32 MB at a time. | Per-teacher quota and a cleanup of uploads never used in a question. |
| B10 | **Unknown `/api` addresses return the web page (200)** instead of an error: the 404 handler is on a comment line (`index.js:536`). | *(Fixed, with a test: `server/test/api-routes.test.js`.)* |
| B11 | **Folders depend on where the server is started** (`files.js:38`, `knowledge.js:9`). Starting from another folder silently uses empty folders. | Build paths from the code's own location. |
| B12 | **Teacher questions are printed to the server log** (`retrieve.js:183`, `assistant.js:122`), so they end up in hosting logs. | Off by default in production; use structured logs with error tracking (e.g. Sentry). |
| B13 | **Data grows forever**: the `requests` table, unused uploads, orphaned history from cleared cookies. | A retention policy (e.g. 12 months) and cleanup jobs. |
| B14 | **Saved answers can be "poisoned".** An answer shaped by an odd question or file is reused word for word for other teachers. | Answers are reused only after review, or only from questions without free-text goals or files. |
| B15 | **Only `SameSite=Lax` against cross-site form posts** (CSRF). | Check the `Origin` header on POST and DELETE. |
| B16 | **Plain web-app serving.** No compression, and no long caching for built files. | Compression (not for streamed answers), `immutable` caching for `/assets`. |

## C. Essential features not built yet

| # | Feature | Why it's essential |
|---|---|---|
| C1 | **Real teacher accounts**: a `users` table, hashed passwords, an admin role, history per teacher, password reset by an admin | Fixes A7, A8, B1 and B2 in one go; needed to know who used what |
| C2 | **Usage limits and a cost view for admins**: per-teacher limits, a daily budget, a page showing usage and cost per day | Fixes A2; the manager can see what the pilot costs |
| C3 | **Deployment package**: a `Dockerfile` for the app, a production compose file or host setup, HTTPS, persistent storage, the embedding model inside the image | Fixes A1; one repeatable way to put it online |
| C4 | **Backups and restore**: `npm run db:backup` / `db:restore`, nightly backups copied off the server, a tested restore | Fixes A10 |
| C5 | **Monitoring**: health check, error tracking, an alert when errors or spending jump | Problems are found before teachers report them |
| C6 | **Admin review of the answer library**: see, edit or hide saved answers; bring back 👍/👎 for teachers | Today nobody checks what gets reused, and there's no quality signal |
| C7 | **Privacy and terms**: what is stored, for how long, who can see it; delete-my-data; JOD's written permission to use the books (README §9.1) | Teachers type real class details and upload school material |
| C8 | **Automatic checks (CI)**: run tests and the build on every change. *(Login and ownership of the API routes are now tested over HTTP: `server/test/api-security.test.js`.)* | Would have caught today's attachment bug |

## Already done well

- Login compares passwords in constant time; the session cookie is signed, httpOnly and expires.
- Every SQL query uses parameters (no SQL injection). History saves use transactions, and counters are updated atomically.
- Uploads get random names and file-type checks (by content, not just the extension). No SVG or HTML is served, and text files are sent as plain text.
- Book routes accept only names that exist in the folder (no path tricks). History, PDF and file downloads are limited to their own browser.
- The AI has no tools and can't fetch web pages; file text is treated as material, not instructions.
- Answers are shown without raw HTML (no script injection); the login redirect only allows the app's own pages.
- Search falls back to keywords if the meaning search fails. Unfinished book indexing resumes after a restart.
- Every AI request's token use is logged in `requests`.
- No dependency vulnerabilities (`npm audit`). `.env` is ignored by git.
