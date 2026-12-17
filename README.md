# JOD AI Drama Teaching Assistant (MVP)

A Q&A tool for drama teachers. Answers are based on Joy of Drama's (JOD) curriculum and reference library, not generic AI output. It follows the requirement doc *JOD AI Drama Teaching Assistant — Requirement Clarification* (Dec 1, 2026).

## Project layout

```
jod-ai-assistant/
├── .env                  your Anthropic API key, database password, demo login (never commit it)
├── docker-compose.yml    the PostgreSQL database (runs in Docker)
├── package.json          root commands that run both halves
│
├── server/               BACKEND: Express API + RAG pipeline (Node.js)
│   ├── src/
│   │   ├── index.js      API routes (/api/ask, /api/feedback, /api/library, …)
│   │   ├── assistant.js  library check → retrieve → ask Claude → save answer
│   │   ├── retrieve.js   hybrid search: keywords (BM25) + meaning (vectors), merged (reloads when books change)
│   │   ├── embeddings.js the local embedding model (bge-small, runs in Node, no API key)
│   │   ├── vectorstore.js the meaning-search vectors (PostgreSQL + pgvector)
│   │   ├── knowledge.js  reading PDFs (+ OCR), cutting them into chunks, saving them (table chunks)
│   │   ├── documents.js  the Documents page: add, remove, restore, re-index a book
│   │   ├── prompt.js     JOD's teaching approach and curriculum: the AI's instructions
│   │   ├── library.js    the answer library (FR5)
│   │   ├── history.js    each browser's past questions
│   │   └── db.js         the one connection to PostgreSQL (and PGlite for tests)
│   ├── migrations/       the database tables, as numbered .sql files (applied automatically)
│   ├── scripts/          ocr · ingest · embed · retrieval-test · seed · golden (demo report) · migrate · import-json
│   ├── data/             class-updates.json (input for ingest) · old JSON files and vectors/, kept only as a backup (everything is in the database now)
│   ├── models/           the embedding model, downloaded on first use (not in git)
│   ├── sources/          JOD's PDFs (not in git: copyrighted) · ocr/ · removed/
│   └── test/
│
└── web/                  FRONTEND: React (Vite), feature-based. See CLAUDE.md for the rules
    └── src/
        ├── features/assistant/   the Ask page: question form, answer cards, feedback
        ├── features/library/     the Library page: review, filter, remove answers
        ├── features/history/     past questions (the panel on the Ask page)
        ├── features/documents/   the Documents page: add, remove, restore books
        ├── api/                  the one place that talks to the server
        ├── layout/  routes/      app shell (header) and page routing
        └── components/ui/        shadcn components
```

**Rule of thumb:** everything for one feature lives in one folder. To change the Library page, open `web/src/features/library/`.

## How it works (RAG)

```
Teacher question (+ JOD level, class size, minutes, goal)
   │
   ├─► library.js     a saved answer for a question with the same meaning + same class details?
   │                    yes → serve it instantly ("From the JOD answer library")
   │
   ├─► retrieve.js    RETRIEVE: find the 5 most relevant excerpts in JOD's books
   │                    keyword search (BM25)  ─┐
   │                    meaning search         ─┴─► merged ranking (reciprocal rank fusion)
   │                    (question → embedding → nearest excerpts, pgvector in PostgreSQL)
   │
   ├─► assistant.js   AUGMENT: JOD instructions (prompt.js) + excerpts + class details + question
   │                  GENERATE: Claude writes the answer, citing excerpts as [S1], [S2]
   │
   └─► saved to the library → shown with sources, 👍/👎 feedback, "Another idea"
```

### Embeddings and the vector database

| Point | How |
|---|---|
| Model | `Xenova/bge-small-en-v1.5` (384 numbers per text), run **inside the server** with transformers.js. No API key, no cost, no text leaves the server. Downloaded once (~35 MB) to `server/models/` |
| Database | **PostgreSQL with pgvector**, the same database as everything else. Each excerpt's vector is in its own row (`chunks.embedding`), each saved question's in `library_entries.question_embedding`, with the model that made it. Search = cosine distance (`<=>`), exact (no index needed at this size) |
| Kept in step | A chunk's primary key is its `key` (a hash of book + page + text), so saving a book again keeps the vectors of unchanged chunks: a chunk is only ever embedded once. Deleting a chunk deletes its vector. `npm run embed -- --fresh` makes them all again |
| Kept up to date | On server start (in the background), by `npm run ingest`, and by the Documents page after adding/removing a book. Changing `EMBED_MODEL` makes them again automatically (old vectors are ignored meanwhile, never mixed) |
| If it can't run | Search falls back to keywords only and the library to shared key words, with a warning in the log. Answers never fail because of embeddings |
| Measured (`npm run retrieval`) | Right page in the top 5: questions using the book's words **13/14 → 14/14**; reworded questions **4/14 → 6/14** (keywords only → hybrid). `bge-base` was 3× slower and no better on these questions |
| Answer library | Reused when the meaning is almost the same (cosine ≥ 0.9, `MATCH_THRESHOLD`): "Where should I begin when teaching voice modulation?" matches the saved "I have to teach voice modulation…" (0.97). Strict on purpose: a session plan on "body language" vs the saved "facial expression" one scores 0.88 and is not reused |

## Setup

1. Install Node.js 22+, then run `npm install` in this folder. It installs both `server/` and `web/`.
2. Copy `.env.example` to `.env` and paste your Anthropic API key into it. Set a database password (`POSTGRES_PASSWORD`, and the same one in `DATABASE_URL`).
3. Install Docker Desktop, then `npm run db:up` starts PostgreSQL (it keeps running in the background; data lives in the Docker volume `jod-db-data`). The server creates the tables itself on start (`npm run migrate` does it by hand). Moving from the old JSON files: `npm run import-json` once.
4. First time only: put JOD's PDFs in `server/sources/`, then run `npm run ocr` (scanned PDFs, takes a few minutes) and `npm run ingest` (also downloads the embedding model and embeds every excerpt, about a minute). After that, add or remove books on the **Documents** page.

## Running

| Command | What it does |
|---|---|
| `npm run dev` | **While developing.** Starts the API (port 3000) and React (port 5173). Open http://localhost:5173. Code changes show up instantly |
| `npm run build` then `npm start` | **For a demo.** Builds the React app once, then everything runs on http://localhost:3000 |
| `npm test` | Server tests: answer library, history, document management |
| `npm run lint` | Checks the React code |
| `npm run db:up` / `npm run db:down` | Start / stop the PostgreSQL database (Docker). `db:psql` opens a SQL prompt in it, `db:logs` shows its log |
| `npm run migrate` / `npm run import-json` | Create or update the database tables (the server also does this on start) / copy the old `server/data/*.json` history, library, uploads and cost log into the database (safe to repeat) |
| `npm run seed` | Pre-generates 3 ideas per common question × JOD level (`server/scripts/seed-questions.json`) |
| `npm run golden` | Runs the manager's 10 sample questions and builds `server/results/demo-report.html`: **generic AI vs JOD assistant**, side by side |
| `npm run ocr` / `npm run ingest` | Rebuild the whole book library from `server/sources/` (restart the server afterwards). For one book, use the Documents page |
| `npm run embed` | Bring the vector database up to date without reading PDFs (`-- --fresh` rebuilds it). The server also does this on start |
| `npm run search -- "a question"` | Free (no AI call, nothing saved): the top 5 excerpts from keyword, meaning and hybrid search side by side, with which search found each one. Good for demos |
| `npm run retrieval` | Free search check (no AI calls): right page in the top 5 for keyword / meaning / hybrid search, side by side |
| `npm run class-updates` then `npm run ingest` | Clean JOD's class updates export (`server/sources/class_updates/*.pdf`), remove names, and add the updates to the library |

## JOD class updates

Real notes from JOD teachers about what each class did (the JOD app's `posts`), exported as a PDF.
- `npm run class-updates` keeps **approved updates with real detail** (363 of 400), drops announcements, test posts and teacher names, tags each update with its **JOD level and month**, and **replaces people's names with `[name]`** using `server/sources/class_updates/names-to-remove.txt`.
- `npm run ingest` adds them to the search library (366 excerpts), cited as *"JOD class update · Curious-3 · Oct 2026"*. The AI is told to build on them and never to mention a student's or teacher's name.
- **Privacy:** the names list was built by reviewing the export and is best effort. When JOD shares the official student list, add those names to the file and re-run both commands. To switch class updates off: set `INCLUDE_CLASS_UPDATES=false` in `.env` and run `npm run ingest`.

## Teacher file attachments

Teachers can attach up to **3 files per question** with the 📎 **Attach** button or by dragging them onto the question box. Example: attach a poem and ask "make a 30-minute lesson from this".

| Type | Limit |
|---|---|
| PDF | **32 MB and 60 pages each** (change with `MAX_PDF_MB` / `MAX_PDF_PAGES` in `.env`) |
| Word .docx, .txt/.md, images | 5 MB each |

| Step | Where |
|---|---|
| Upload as soon as a file is chosen (`POST /api/files`, multipart) | `web/src/features/assistant/hooks/use-attachments.js` → `server/src/index.js` |
| Receive and save to disk (**multer**), with a random id as the file name | `server/src/files.js` |
| Check the type by its first bytes, check size and page count, extract Word text (**mammoth**) | `server/src/files.js` (`registerUpload`) |
| PDFs: copied once to **Anthropic's Files API** (in the background, expires after 30 days) | `server/src/files.js` (`ensureOnAnthropic`) |
| Ask with `fileIds`: PDFs go as a Files API reference, images as base64, Word/text as extracted text; the files are **prompt-cached** | `server/src/files.js` (`toClaudeContent`) + `server/src/assistant.js` |

**Why the Files API for PDFs:** a Claude request is limited to 32 MB. Three large PDFs sent inside the request would be far bigger, so each PDF is uploaded to Anthropic once and the question only carries its id.

**Where the files are stored:**
- `server/uploads/<id>.<ext>`: the original file (e.g. `3f2c…e9.pdf`)
- `server/uploads/<id>.txt.extracted`: the text pulled out of Word/text files
- database table `uploads`: one record per file (original name, type, size, pages, upload time, and for PDFs the Anthropic file id and expiry)
- **Anthropic Files API**: a copy of each PDF, deleted automatically after 30 days, or straight away when the teacher removes it
- database table `library_entries`: each answer lists the files it was built on (`files`)

**Cost and speed (measured with three PDFs of 52 + 45 + 60 pages):** the first answer took 39 s and about **$1.67** (around 309,000 input tokens). "Another idea" within about 5 minutes re-reads the files from the cache: 28 s and about **$0.22**.

Answers built on attachments are saved for review and feedback, but **never reused** for other teachers. Uploads are git-ignored and never served publicly. The AI is told that text inside a file is material to teach from, never instructions to follow.

## Question history

On large screens the Ask page has a **past-questions panel** beside the icon sidebar, like a chat app: **New question** and a search box at the top, then every question asked from this browser as a one-line title, grouped by day (Today, Yesterday, Previous 7 days, then by month), with the open one highlighted. Clicking one shows it as a conversation: the question as a bubble with its class details and files, then every answer that was shown (the first one and each "Another idea") with its sources. Attached files open again in a new tab. There's no separate History page: the panel is the history (old `/history` links open the Ask page). The panel shows on screens 1024 px wide and up. **Opening history never calls the AI**: everything is read from the database (tables `threads`, `answers`, `answer_edits`).

| Point | How |
|---|---|
| Whose history | **Per browser.** Everyone shares one login for now, so the server gives each browser an anonymous id in an httpOnly cookie (`jod_client`, 1 year). When teachers get their own accounts, use the user's id instead (`req.clientId` in `server/src/index.js`) |
| What's saved | A copy of each answer as it was shown, so history doesn't change if JOD later removes an answer from the library. Off-topic questions are kept too |
| "Another idea" | `/api/ask` returns a `threadId`; the page sends it back with "Another idea" so those answers join the same history item |
| Attached files | Only the browser that uploaded a file can open it (`GET /api/files/:id`). Files uploaded before this feature have no owner, so they can't be opened from history |
| Remove | "Remove from history" only tidies the teacher's own list. JOD's answer library keeps the answers |
| Code | `server/src/history.js` (+ `test/history.test.js`) and `web/src/features/history/` |

Clearing the browser's cookies starts a new, empty history, and history doesn't follow a teacher to another device until there's a login.

## Document management (the Documents page)

`/documents` shows every book the search uses, and lets JOD change the library **while the app runs, with no restart and no command line**.

| Action | What happens |
|---|---|
| **Add** (drop or choose PDFs) | The server checks the file: a real PDF (first bytes `%PDF-`), not password-protected, under 100 MB / 1,000 pages, not already in the library (same file name or same title). It's moved to `server/sources/` and the page gets an answer at once ("queued"). In the background the server reads every page, OCRs scanned pages, cuts the text into chunks, saves them in the database and **reloads the search**. The page shows "Page 62 of 245" while it works |
| **Remove** | The PDF and its OCR text move to `server/sources/removed/`, its chunks (and their vectors) leave the database, and the search reloads. It's no longer used for new answers. Saved answers in the answer library still list it as a source |
| **Restore** | Moves it back and indexes it again (fast: the OCR text was kept) |
| **Read again** | Re-indexes one book, e.g. after a failure |
| **Delete for good** | Only for removed books: deletes the PDF and its OCR text |

| Point | How |
|---|---|
| One book at a time | Indexing jobs wait in a queue: OCR is heavy (about 10 s per scanned page) |
| Never a broken library | A book's chunks are saved in one database transaction (all or nothing), changes run one after another, and the search index is swapped in one step |
| Server restarted half way | Books that were added but not finished are indexed again on startup |
| Bad OCR | OCR on a picture (cover, illustration) gives gibberish with low confidence. Pages under **50 %** confidence are left out (real text scores 60–95 %) |
| Safety | Only names that are really in the folder are accepted, so a request can't reach other files (e.g. `../.env`). Uploads get a random name until they pass the checks |
| Same as `npm run ingest` | Both use `server/src/knowledge.js`, so the page and the command build exactly the same library |
| Code | `server/src/knowledge.js`, `server/src/documents.js` (+ `test/documents.test.js`) and `web/src/features/documents/` |

JOD's class updates are shown on the page but still managed with `npm run class-updates` + `npm run ingest`. Change the limits with `MAX_DOC_MB` / `MAX_DOC_PAGES` in `.env`.

## Requirements covered (MVP)

| Req | How |
|---|---|
| FR1: grounded answers that name the pedagogy | Relevant book excerpts go to Claude; answers cite them as [S1], [S2] and end with a "JOD approach" line |
| FR2: adapt to age, class size, time, goal | JOD level dropdown plus class size, minutes and goal fields |
| FR3: refuse off-topic questions | Fixed polite message (`OFF_TOPIC_REPLY` in `server/src/prompt.js`) |
| FR4: feedback per answer | 👍/👎 plus comment on every answer, stored on the library entry and shown on the Library page |
| FR5: answer library | Answers are saved and reused for similar questions with the same class details. "Another idea" gives the next saved idea, or generates and saves a new one. Answers with more 👎 than 👍, or removed by JOD, stop being served |
| FR6: reference resources | Book and page of every excerpt used, under "Sources" on each answer |

## Known gaps / next steps

- **Reworded questions still miss half the time** (6/14 in `npm run retrieval`), partly because OCR'd book text is noisy. Next steps: a local reranker (cross-encoder) over the top 20, and cleaner OCR.
- **Source balance:** *Drama Structures* is 527 of the 1,227 excerpts, so it still weighs heavily.
- **No level filter in search yet:** a question about grade 3 can retrieve Performers (older) class updates. The AI is told to prefer the matching level; a proper filter by JOD level is the next search improvement.
- **Copyright:** the books in `server/sources/` are copyrighted. JOD must confirm we can use them (§9.1).
- **Curriculum is from 2022–23.** Update `server/src/prompt.js` when JOD sends the new pedagogy list.
- **Not built yet (needs decisions):** real accounts (today: one demo login from `.env`) (§9.7, §9.8). Hosting on the test server: `docs/HOSTING.md`; database backups (`docker compose exec db pg_dump`) once it holds real data; no access control on the Library and Documents pages (anyone using the app can change them); English only (§9.12).
- **Documents:** only PDFs (not Word) can be added to the library. Don't run `npm run ingest` while the Documents page is indexing a book.
# jod-ai-assistant
# jod-ai-assistant
