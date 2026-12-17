# How the JOD app is connected to its database (explained simply)

## 1. The big picture in one sentence

The app saves teachers' questions, answers, saved answers, file records and AI costs in a **PostgreSQL database running in Docker**. It connects through **one file, `server/src/db.js`**, using an address and password kept in the private **`.env`** file.

```
Teacher's browser
      │  (asks a question)
      ▼
App server (Node.js, server/src/index.js)          ← the "front desk": receives requests
      │
      ├── history.js   (conversations)  ┐
      ├── library.js   (saved answers)  │  the "departments": each knows its own data
      ├── files.js     (upload records) │
      └── assistant.js (cost log)       ┘
                 │  all of them call ▼
            db.js  (the ONE connection point)      ← the "telephone operator"
                 │  reads DATABASE_URL from .env
                 ▼
   PostgreSQL 17 in Docker (container "jod-db")    ← the "records office"
                 │
   Docker volume "jod-db-data"                     ← the "filing cabinet" where data stays safe
```

**Analogy:** the app is an office. `index.js` is the front desk, the feature files are departments, `db.js` is the one telephone operator every department calls, and PostgreSQL is the records office in a secure building (Docker). `.env` holds the records office's phone number and door code.

---

## 2. The setup files (outside the code)

| File | What it does |
|---|---|
| `docker-compose.yml` | The recipe for the database: PostgreSQL 17 (`pgvector/pgvector:pg17` image), name `jod-db`, password from `.env`, port 5432 open **only to this computer**, data kept in the volume `jod-db-data`, a health check |
| `.env` | Private settings (never shared): `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` (used by Docker to create the database) and **`DATABASE_URL`** (used by the app to connect) |
| `.env.example` | The same settings with placeholders, safe to share, as a template for other computers |
| `package.json` (root) | Short commands: `db:up` (start), `db:down` (stop), `db:logs`, `db:psql` (SQL prompt), `migrate`, `import-json` |
| `server/migrations/001_initial.sql` | The definition of every table (columns, links, indexes) |

**`DATABASE_URL`** = `postgres://USER:PASSWORD@localhost:5432/DATABASE`: the database's address plus its login, on one line.

---

## 3. The heart: `server/src/db.js`

Every other file talks to the database **only** through this file. It offers 4 functions:

| Function | What it does | Example use |
|---|---|---|
| `query(sql, params)` | Runs one SQL statement and returns the rows | `query("SELECT * FROM uploads WHERE id = $1", [id])` |
| `transaction(fn)` | Runs several statements as one package: **all succeed or none happen** | saving a conversation + its answers together |
| `migrate()` | Creates or updates the tables (see section 5) | server start, `npm run migrate` |
| `closeDb()` | Waits for unfinished saves, then closes the connection | at the end of scripts |

**What happens inside, step by step:**

1. **Connect only when first needed.** The first time any part of the app calls `query`, `db.js` reads `DATABASE_URL` and connects.
2. **A connection pool.** It keeps **up to 10 connections** open and reuses them (`pg.Pool`), like having 10 phone lines instead of dialling again for every call.
3. **Create the tables, then serve requests.** Right after connecting, it runs any migrations that haven't run yet.
4. **Retry if the database wasn't ready.** If connecting fails (e.g. Docker was still starting), it forgets the failure and tries again on the next request.
5. **Two "backends", same functions:**
   - `postgres://…` uses the **real PostgreSQL** through the `pg` library (the normal case)
   - `pglite:memory` uses **PGlite**, a tiny PostgreSQL that runs inside the program, used **only by the tests** so they don't need Docker
6. **Transactions:** `BEGIN` → do the work → `COMMIT`. If anything fails, `ROLLBACK` undoes it, so a half-saved conversation can never exist.

**Important rule:** values are always passed as `$1, $2…` parameters, never glued into the SQL text. That's what stops **SQL injection** (someone typing SQL into a question to attack the database).

---

## 4. The files that use the database

### `server/src/history.js`: conversations (tables `threads`, `answers`, `answer_edits`)
- **Saves** each question and every answer shown: the first answer, "Another idea", follow-ups (`recordAnswer`)
- **Lists and opens** a browser's history (`listHistory`, `getThread`)
- **Edit question** (`replaceFromQuestion`), **change part of an answer / undo** (`reviseAnswer`, `undoEdit`)
- **Delete** one conversation or clear all (`deleteThread`, `clearHistory`)
- **Safety:** each change runs in a **transaction** and locks the conversation (`FOR UPDATE`), so if two answers are saved to one conversation at the same moment, they wait for each other instead of one overwriting the other

### `server/src/library.js`: saved answers for reuse (table `library_entries`)
- **Saves** every new on-topic answer (`addEntry`), so the next teacher with the same question gets it instantly and for free
- **Finds** a reusable answer for a new question (`findMatches`): same class details + similar meaning
- **Counters** (times reused, 👍/👎) are increased **inside the database** (`UPDATE … served = served + 1`), so two teachers at once never lose a count
- **Hide** an answer from reuse (`setHidden`)

### `server/src/files.js`: uploaded file records (table `uploads`)
- **Saves** each upload's details: name, type, size, pages, owner browser (`saveRecord`)
- **Finds** files by id (`getFiles`) and checks that the browser asking owns the file (`fileForClient`)
- **Deletes** the record together with the file (`deleteFile`)
- The **file itself** stays on disk in `server/uploads/`. The database holds its "library card"

### `server/src/assistant.js`: the AI and the cost log (table `requests`)
- After each AI answer, writes **one row to `requests`**: the type (ask / library / follow-up / revise), the question, and the tokens used (cost)
- This write **never slows down or breaks the answer**: if it fails, the server only prints a warning
- Also uses `library.js` to save new answers and find reusable ones

### `server/src/index.js`: the API routes (the front desk)
- Every route that saves or reads data **waits** (`await`) for the database before replying
- **On startup** it calls `migrate()`: prints **"Database: connected"**, or a warning telling you to run `npm run db:up`
- **If the database is down**, teachers get a clear message ("The database isn't reachable right now") instead of a crash

### Scripts (`server/scripts/`)
| Script | Command | What it does |
|---|---|---|
| `migrate.js` | `npm run migrate` | creates or updates the tables by hand |
| `import-json.js` | `npm run import-json` | one-off copy of the old JSON files into the database; safe to repeat (skips what's already there) |
| `seed.js`, `embed.js`, `ingest.js`, `golden.js` | data tools | use the library; call `closeDb()` at the end so they finish cleanly |

### Tests (`server/test/`)
- `history.test.js`, `library.test.js`, `files.test.js` set `DATABASE_URL=pglite:memory`, a **real PostgreSQL inside the test**: no Docker needed, and your real data is never touched
- They include checks that saves at the same moment are all kept, and that a made-up id finds nothing instead of failing

---

## 5. Migrations: how the tables get created

- **A migration** = a numbered `.sql` file in `server/migrations/` that creates or changes tables. Today there is one: `001_initial.sql`.
- **On every start**, `db.js`:
  1. takes a **lock**, so two servers starting together don't both do it
  2. creates `schema_migrations` (the list of done migrations) if missing
  3. runs each `.sql` file **not yet in that list**, in number order, and records it
- **A brand-new computer or server gets the right tables automatically**, with nothing done by hand.
- **To change tables later:** add `002_….sql`. Never edit a file that has already run.

**Analogy:** migrations are a building's renovation log. Each renovation is done once, written in the log, and a new building gets every renovation applied in order.

---

## 6. The tables (what is where)

| Table | One row = | Linked to |
|---|---|---|
| `threads` | one conversation (first question, class details, files) | belongs to a browser (`client_id`) |
| `answers` | one answer in a conversation | `thread_id` → `threads` (deleting a conversation deletes its answers) |
| `answer_edits` | one "change this part" edit (old and new text, for Undo) | `answer_id` → `answers` |
| `library_entries` | one saved answer for reuse, with its counters | answers point to it with `library_id` |
| `uploads` | one attached file's details | the file itself is in `server/uploads/` |
| `requests` | one AI request with its token cost | none |
| `schema_migrations` | one applied migration | none |

---

## 7. The journey of one question (what gets saved, and when)

1. The teacher clicks **Ask**, and `index.js` receives it.
2. `library.js` checks for a saved answer (a database read). If one is found, it's served instantly and costs nothing.
3. Otherwise, the AI writes the answer and the teacher sees it appear live. **Nothing is saved yet.**
4. When the AI finishes:
   - `library.js` saves it as a reusable answer (`library_entries`)
   - `assistant.js` logs the cost (`requests`)
   - `history.js` saves the conversation and answer (`threads` + `answers`) in one transaction
5. The browser gets "done", and the answer appears in the history panel.

---

## 8. Moving from JSON files to the database (what we did)

| Before | Problem | Now |
|---|---|---|
| `history.json`, `library.json`, `uploads.json`, `requests.jsonl` | two saves at the same moment could overwrite each other; the whole file was rewritten on every save; slow as it grows | PostgreSQL tables: safe saves at the same moment, fast lookups by index, scales to millions of rows |

- `npm run import-json` copied 59 conversations, 70 saved answers, 9 file records and 175 cost-log rows. I checked the copies matched the files.
- The old JSON files are kept as a **backup only**. The app no longer reads or writes them.
- **Then the book library moved in too** (migration `003_books_and_vectors.sql`): `documents.json` → table `documents` (8 books), `chunks.json` → table `chunks` (1,225 excerpts), and the search index (`vectors/`, LanceDB) → a `vector` column on each excerpt and saved question (the **pgvector** extension). Search quality was checked afterwards with `npm run retrieval`: the same or better.
- **Still files, on purpose:** only the files themselves: JOD's PDFs (`sources/`) and teachers' attachments (`uploads/`). The database keeps their details.

---

## 9. Safety and reliability (what's already done)

- **Password and address in `.env`**, not in the code
- **Database reachable only from this computer** (`127.0.0.1:5432`)
- **Parameters (`$1`) everywhere:** no SQL injection
- **Transactions + row locks:** no half-saved or lost conversations
- **Atomic counters:** no lost 👍/👎 or reuse counts
- **Each browser only sees its own history and files:** every query filters by `client_id`
- **Clear error if the database is down**, and automatic reconnect when it's back

**Not done yet (from PRODUCTION-REVIEW.md):** backups, a connection timeout, real teacher accounts (history is per browser today).

---

## 10. Questions your manager may ask

| Question | Short answer |
|---|---|
| Why PostgreSQL? | Free, reliable, used everywhere, handles many users, offered by every cloud host; can also do AI vector search later (pgvector) |
| Why Docker? | No PostgreSQL install on Windows; the same version for everyone; one command to start |
| How does the app find the database? | `DATABASE_URL` in `.env`; `db.js` reads it when the app first needs the database |
| How are the tables created? | Automatically on start, from the `.sql` migration files |
| What if two teachers save at once? | Transactions, row locks and atomic counters keep every save |
| What if the database is down? | The app keeps running, shows a clear message, and reconnects when it's back |
| How do you test without Docker? | PGlite: a real PostgreSQL inside the tests |
| How do we move to a production database? | Change `DATABASE_URL` to the new address; the tables are created automatically on first start |
| Is the data backed up? | Not yet. It's on the list before the pilot |

**One-liner:** "The app talks to a PostgreSQL database in Docker through a single connection file, `db.js`, using credentials kept in a private `.env` file. Tables are created automatically from migration files, every save is safe even when many teachers use the app at once, and all our existing data has been moved in."
