// Backend endpoints (see server/src/index.js). Paths start with "/".
export const API_PATHS = {
  AUTH_LOGIN: "/api/auth/login", // { username, password } -> { user } + session cookie
  AUTH_LOGOUT: "/api/auth/logout",
  AUTH_ME: "/api/auth/me", // -> { user } or { user: null }
  ASK: "/api/ask",
  FOLLOW_UP: "/api/follow-up", // a follow-up question about the answers in one conversation (history item)
  REVISE: "/api/revise", // change one selected part of an answer (streamed)
  REVISE_UNDO: "/api/revise/undo", // undo the latest change to an answer
  EDIT_QUESTION: "/api/edit-question", // ask an edited question again; its new answer replaces the later ones (streamed)
  LEVELS: "/api/levels",
  FILES: "/api/files", // GET /api/files/:id opens a file again (only for the browser that uploaded it)
  HISTORY: "/api/history",
  DOCUMENTS: "/api/documents", // the books the search uses: add, remove, restore, re-index
};

// AI answers can take a while (the model thinks before answering), and reading three
// 60-page PDFs takes longer still, so allow up to 5 minutes. Big uploads also use this.
export const REQUEST_TIMEOUT_MS = 300_000;
