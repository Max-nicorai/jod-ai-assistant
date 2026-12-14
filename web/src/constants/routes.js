export const ROUTES = {
  HOME: "/",
  LOGIN: "/login", // ?redirect=<page to open after logging in>
  HISTORY: "/history", // only the base of HISTORY_ITEM now: the list itself is the panel on the Ask page
  HISTORY_ITEM: "/history/:id",
  DOCUMENTS: "/documents",
};

/** Link to one past question in the history. */
export const historyItemPath = (id) => `${ROUTES.HISTORY}/${encodeURIComponent(id)}`;
