// Small display helpers for the Documents page.

export const formatDate = (iso) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : null;

export const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;

/** Still being worked on by the server (the page polls while any book is in this state). */
export const isBusy = (doc) => doc.status === "queued" || doc.status === "processing";
