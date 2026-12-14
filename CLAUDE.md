# Project Guide for Claude

JOD AI Drama Teaching Assistant (MVP). Two halves:
- `server/`: Node 22 + Express API and the RAG pipeline (plain JS, ESM): hybrid search = BM25 + local
  embeddings (`embeddings.js`, transformers.js) in an embedded LanceDB vector store (`vectorstore.js`). See README.
  History, the answer library, uploads' records and the cost log are in **PostgreSQL** (Docker, `docker-compose.yml`),
  reached ONLY through `server/src/db.js` (`query`, `transaction`). Schema changes = a new numbered file in
  `server/migrations/` (applied on start and by `npm run migrate`; never edit one that has run). Book excerpts
  (`chunks.json`), `documents.json` and `vectors/` are still files.
- `web/`: React (Vite, **JavaScript**) frontend using a **Feature-Based (Hybrid) architecture**.

The frontend rules below are mandatory. **No duplicate files and no alternative patterns** (second API layer,
axios, Context for server data, another state library, a second router setup) without explicit approval.

## Commands (npm workspaces, run from the root)
- `npm run dev`: server on :3000 + Vite on :5173 (open :5173; `/api` is proxied)
- `npm run build`: production build of `web/` (must pass before any task is done)
- `npm start`: server on :3000, also serving `web/dist`
- `npm run lint`: oxlint (web). `only-export-components` warnings in `components/ui/*` are expected
- `npm test`: server tests (`node --test`)
- Database: `npm run db:up` (start PostgreSQL in Docker; needed before `npm run dev`) · `db:down` · `db:logs` · `db:psql` ·
  `npm run migrate` · `npm run import-json` (one-off copy of the old `data/*.json` files; safe to repeat)
- Data: `npm run ocr` · `npm run ingest` · `npm run embed` · `npm run retrieval` · `npm run seed` · `npm run golden` (server)
- Tests run offline: they set `EMBED_PROVIDER=fake`, a temp `VECTORS_DIR` and `DATABASE_URL=pglite:memory` (PGlite: a real
  PostgreSQL inside the test process, no Docker). Scripts that touch the database end with `await closeDb()`
- `.env` lives at the root and is read by the server (`--env-file-if-exists=../.env`)

## Frontend stack
Vite 8 · React 19 · Tailwind CSS v4 (`@tailwindcss/vite`; no tailwind.config / postcss config) ·
shadcn/ui (`radix-vega`, lucide) re-themed to Joy of Drama · Redux Toolkit + RTK Query · react-router-dom 7 (BrowserRouter) ·
react-hook-form + zod · sonner · react-markdown + remark-gfm · prompt-kit (chat UI, shadcn registry)

## Folder structure (web/src)
```
main.jsx  App.jsx  index.css
app/store                 # store wiring; registers baseApi (no slices yet)
api/                      # responseAdapter + baseApi ONLY (baseQueryWithReauth; no tokenRefresh: the session is an httpOnly cookie)
config/env                # ONLY reader of import.meta.env
constants/                # api, routes, storage
routes/                   # AppRoutes, PrivateRoute (every page but login), PublicRoute (the login page)
layout/                   # Layout, Header (top bar), MobileMenu (☰ slide-out), UserMenu (name + Log out), Sidebar (left icon nav), NotFound, AppToaster
features/auth/            # authApi (getMe, login, logout), pages/LoginPage, schemas/loginSchema
features/assistant/       # assistantApi, answerStream, pages/AssistantPage, components/, hooks/, schemas/, constants
features/history/         # historyApi, pages/HistoryItemPage, components/ (HistoryPanel, shown by HistorySidebar on large screens and in the ☰ slide-out menu (layout/MobileMenu) on phones/tablets; rows have a ⋯ menu: Rename, Pin, Delete)
features/documents/       # documentsApi, pages/DocumentsPage, components/ (read/add/remove the books the search uses)
components/ui/            # shadcn CLI output incl. prompt-kit (prompt-input, message, chat-container…), don't hand-edit
components/loaders/       # PageLoader, SectionLoader
shared/                   # components/Markdown (used by both features), config/routes.config (NAV), currentChat
lib/utils  utils/         # cn() · lazyWithRetry, LazyErrorBoundary, storage, getApiErrorMessage
```

## Placement rules (stop at first yes)
1. shadcn CLI output → `components/ui/`
2. Base API / backend response shapes / store → `api/` or `app/`
3. Route definition → `routes/`
4. App shell → `layout/`
5. Used by ONE feature → `features/<that-feature>/`
6. Domain-aware, used by 2+ features → `shared/`
7. Generic, no business knowledge → `components/` · `hooks/` · `utils/` · `lib/`

Unsure → keep it in the feature and ask before creating a new top-level folder.

## Import rules
- Always use the `@/` alias. No `../../` across folders (siblings inside a feature may use `../`).
- `components/`, `hooks/`, `utils/`, `lib/`, `api/` never import `features/` or `shared/`. `shared/` never imports `features/`.
- Features never import another feature's internals. The only exceptions are hooks exported from `<x>Api`
  (e.g. `history` uses `useGetLevelsQuery` from `@/features/assistant/assistantApi`; the Ask page uses
  `useLazyGetHistoryItemQuery` from `@/features/history/historyApi`).

## Naming
Folders `kebab-case` · components `PascalCase.jsx` · hooks `use-<name>` · APIs `<name>Api` · schemas `<name>Schema` ·
shadcn files stay as generated.

## State management
- **Server state = RTK Query only.** Never copy API data into slices, Context, or local caches.
- Page-local UI state (the current question, answers shown) = `useState` in the page. The Ask page's open
  conversation survives leaving the page: `shared/currentChat` keeps only its history id (sessionStorage), and the
  page reloads it from the history (RTK Query) on return. The history panel's row for it links back to the Ask page,
  and "Continue this conversation" on any past question (`continueChat`) makes that one the open conversation.
- Client state shared across pages = a feature slice registered in `app/store` (none yet).
- Context = UI-only global state (none at the moment).

## RTK Query pattern
- One `createApi` in `api/baseApi` (`endpoints: () => ({})`). Each feature calls `baseApi.injectEndpoints(...)`.
- Backend shapes are handled ONLY in `api/responseAdapter`. The server returns plain JSON, errors as `{ error }`.
- Cache: queries `providesTags`, mutations `invalidatesTags`. Current tag types: `Auth`, `History`, `Documents`.
- Endpoints: `constants/api` (`/api/auth/login`, `/api/auth/logout`, `/api/auth/me`, `/api/ask`, `/api/follow-up`, `/api/edit-question`, `/api/revise`, `/api/revise/undo`, `/api/levels`, `/api/files`, `/api/history` (`PATCH /api/history/:id { title?, pinned? }` renames / pins: `useUpdateHistoryItemMutation`, optimistic), `/api/documents`).
- **Approved exception: streamed answers.** `/api/ask`, `/api/follow-up`, `/api/edit-question` (ask an edited
  question again; its new answer replaces that question's answer and everything after it) and `/api/revise` (change
  one selected part of an answer) stream the answer as it's written
  (server-sent events, `server/src/sse.js`), which RTK Query can't do. They're read ONLY by
  `features/assistant/answerStream.js` (fetch + ReadableStream, errors thrown in RTK Query's shape); the answer is
  page state in `AssistantPage`, and `answerSaved(threadId)` from `assistantApi` invalidates the History tags
  afterwards. Before the text the server sends `step` events (shown as a checklist, `AnswerProgress`); the
  Stop button / Esc aborts the fetch, `sendAnswer` (in `sse.js`) sees the closed connection and aborts the Claude call
  (nothing saved; the stopped request is still logged with its tokens). Every other request stays in RTK Query (including `/api/revise/undo`: `useUndoEditMutation`).
- File downloads are plain links (the browser cookie identifies the teacher): attached files
  (`/api/files/:id`, `HistoryFiles`) and "Download PDF" (`/api/history/:id/answers/:answerId/pdf`,
  `shared/components/DownloadPdfButton`; the server builds the PDF in `server/src/pdf.js` with pdfkit + marked).
- The answer library (saved answers that get reused) is server-only: there is no Library page or 👍/👎 feedback
  in the web app (removed on request). The server still has `/api/library` and `/api/feedback`.

## Routing
- All routes in `routes/AppRoutes`. **Every page uses `lazyWithRetry(() => import(...))`**, inside `<Layout>`.
- Login (one demo account from `.env`: `AUTH_USERNAME`, `AUTH_PASSWORD`, `AUTH_NAME`, `SESSION_SECRET`; see
  `server/src/auth.js`). The server sets a signed httpOnly session cookie (12 h); every `/api` route except
  `/api/auth/*` returns 401 without it. `GET /api/auth/me` → `{ user }` or `{ user: null }` (tag `Auth`).
- `PrivateRoute` wraps every page except `/login` (not logged in → `/login?redirect=…`); `PublicRoute` wraps the
  login page (logged in → `getSafeRedirect(redirect)`, which only allows this app's own paths).
- Any 401 (`baseQueryWithReauth`, or a streamed answer via `dispatch(sessionEnded())`) re-checks `getMe`, so the
  guard shows the login page. Log out: `forgetChat()`, go to `/login`, then `baseApi.util.resetApiState()`.
  No `tokenRefresh`/`AuthGate`: there's no token in the browser.
- History is still per browser (the anonymous `jod_client` cookie, `threads.client_id`), so people sharing the demo
  account don't see each other's questions. Real accounts should add a users table and move it to the user's id.

## Forms
react-hook-form + `zodResolver` + shadcn `Field` / `FieldLabel` / `FieldError` (the `form` component isn't in this
preset's registry; Selects use react-hook-form `Controller`). Schemas live in `features/<x>/schemas/`.
Chat inputs use prompt-kit `PromptInput` through a `Controller` (Enter sends, Shift+Enter is a new line).

## Loading, errors, empty states
- Page level: `Suspense` + `PageLoader` (routes) / `SectionLoader` (layout outlet), behind `LazyErrorBoundary`.
- Every data view handles loading, error (with retry), and empty states. Errors go through `getApiErrorMessage`.

## i18n
English only for now (approved; languages are an open question for JOD). If added: i18next with `en` + `hi`.

## Env
Only `config/env` reads `import.meta.env`. `VITE_API_BASE_URL` is optional (empty = same origin).

## shadcn/ui
Add components only via `npx shadcn@latest add <name>` (run inside `web/`). Don't edit `components/ui/*`;
wrap them in `shared/components/` instead. prompt-kit components come the same way
(`npx shadcn@latest add "https://prompt-kit.com/c/<name>.json"`); answer "no" when the CLI asks to overwrite
`button.jsx` (it's JOD-themed). Answers use our own `shared/components/Markdown` (not prompt-kit's `markdown`):
its `annotate` prop adds `data-md-start/end` source positions that "change this part" relies on.
`web/package.json` has `"sideEffects": ["**/*.css"]` so unused generated code (shiki) is tree-shaken: keep it.

## Joy of Drama theme (required: must match the JOD web app, `C:\Users\maxbg\jod-web`)
- Tokens live in `web/src/index.css` (`:root`), copied from jod-web's CSS: pink `--jod-pink` #db2777 (buttons, focus),
  `--jod-pink-strong` #e91e63 + `--jod-pink-soft` #ffe6f2 (active nav), page #fafafa, borders #e5e7eb,
  muted text #6b7280, headings #111827, body #333, 6px corners. Tailwind utilities: `bg-brand`, `text-brand`,
  `bg-brand-soft`, `text-brand-strong`, `border-brand`.
- Fonts (in `web/public/fonts`, same as jod-web): body FuturaBT, `h1`/`h2` TheBoldFont 700.
- Logos (in `web/public`): `ic_launcher.png` (top bar wordmark), `jod_logo.png` (round logo, favicon).
- Layout mirrors jod-web's dashboard: fixed white 60px top bar, fixed 5rem left icon sidebar (hidden on phones,
  where the top bar is Claude-style: ☰ menu with the pages, past questions and Log out · logo centred · New question), cards white with a soft shadow.
- Small screens: the `compact:` variant (index.css: width < 640px OR height ≤ 500px, i.e. a phone upright or sideways)
  shrinks the Ask page chat box to one row; use it for anything that must give the answer more room on phones.
- **Light mode only**, like jod-web: no dark mode, no theme toggle. Don't use `dark:` classes.
- When jod-web's look changes, update the tokens here rather than hard-coding new colours in components.
