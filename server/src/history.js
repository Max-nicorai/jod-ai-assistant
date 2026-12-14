// QUESTION HISTORY: each teacher's own past questions, answers and attached files,
// so they can look back at them without asking the AI again.
//
// "Each teacher" means "each browser": index.js gives every browser an anonymous id in a cookie
// (req.clientId) and history is filed under it. With real accounts, pass the user's id instead and
// nothing here needs to change.
//
// One history item ("thread") = one conversation: the first question, with every answer the teacher
// saw, in order: the first answer, each "Another idea", and each follow-up question's answer
// (those carry `followUp`: the follow-up question). Each answer has an `id`; when the teacher changes
// part of it, the answer text is updated and the change is kept in `edits` (for Undo).
// Answers are stored as a copy of what was shown, so the history stays the same even if JOD later
// removes the answer from the library.
//
// Storage: PostgreSQL (db.js), tables threads → answers → answer_edits (migrations/001_initial.sql).
// The rest of the code works on whole thread objects, as before: a change loads the thread with a
// row lock (FOR UPDATE: two saves to one conversation wait for each other instead of one overwriting
// the other), changes it, and saves it, all in one transaction.

import crypto from "node:crypto";
import { query, transaction } from "./db.js";
import { threadFiles } from "./conversation.js";
import { applyEdit, undoLastEdit } from "./revise.js";

const plain = { query }; // reading outside a transaction
const iso = (value) => (value instanceof Date ? value.toISOString() : value);
const json = (value) => JSON.stringify(value ?? null);

// ---------- rows ⇄ thread objects ----------

function toAnswer(row, edits) {
  return {
    id: row.id,
    ...(row.follow_up ? { followUp: row.follow_up } : {}),
    ...(row.follow_up && row.files.length ? { files: row.files } : {}), // files attached to this follow-up
    libraryId: row.library_id,
    answer: row.answer,
    sources: row.sources,
    offTopic: row.off_topic,
    fromLibrary: row.from_library,
    createdAt: iso(row.created_at),
    ...(edits.length ? { edits } : {}),
    ...(row.edited_at ? { editedAt: iso(row.edited_at) } : {}),
  };
}

const toEdit = (row) => ({
  start: row.start_offset,
  before: row.before_text,
  after: row.after_text,
  instruction: row.instruction,
  addedSources: row.added_sources,
  createdAt: iso(row.created_at),
});

/** One of this browser's threads with its answers (and their edits), or null. `lock`: inside a transaction. */
async function loadThread(db, clientId, id, { lock = false } = {}) {
  if (typeof id !== "string" || typeof clientId !== "string") return null;
  const [row] = await db.query(`SELECT * FROM threads WHERE id = $1 AND client_id = $2${lock ? " FOR UPDATE" : ""}`, [
    id,
    clientId,
  ]);
  if (!row) return null;
  const answers = await db.query("SELECT * FROM answers WHERE thread_id = $1 ORDER BY position", [id]);
  const edits = await db.query(
    `SELECT e.* FROM answer_edits e JOIN answers a ON a.id = e.answer_id
     WHERE a.thread_id = $1 ORDER BY e.answer_id, e.seq`,
    [id]
  );
  const editsOf = new Map();
  for (const e of edits) editsOf.set(e.answer_id, [...(editsOf.get(e.answer_id) || []), toEdit(e)]);
  return {
    id: row.id,
    clientId: row.client_id,
    question: row.question,
    title: row.title ?? null, // the teacher's own name for it (null = the question is shown)
    pinned: Boolean(row.pinned_at),
    details: row.details,
    files: row.files,
    answers: answers.map((a) => toAnswer(a, editsOf.get(a.id) || [])),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

/** Save a whole thread (new or changed) inside a transaction: the thread row, its answers in order, their edits. */
async function saveThread(tx, thread) {
  await tx.query(
    `INSERT INTO threads (id, client_id, question, details, files, created_at, updated_at)
     VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7)
     ON CONFLICT (id) DO UPDATE SET question = EXCLUDED.question, details = EXCLUDED.details,
       files = EXCLUDED.files, updated_at = EXCLUDED.updated_at`,
    [thread.id, thread.clientId, thread.question, json(thread.details || {}), json(thread.files || []), thread.createdAt, thread.updatedAt]
  );

  // Answers no longer in the thread go first (their edits with them), so positions can be reused.
  const keep = new Set(thread.answers.map((a) => a.id));
  for (const { id } of await tx.query("SELECT id FROM answers WHERE thread_id = $1", [thread.id])) {
    if (!keep.has(id)) await tx.query("DELETE FROM answers WHERE id = $1", [id]);
  }
  for (const [position, a] of thread.answers.entries()) {
    await tx.query(
      `INSERT INTO answers (id, thread_id, position, follow_up, files, library_id, answer, sources,
                            off_topic, from_library, created_at, edited_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8::jsonb, $9, $10, $11, $12)
       ON CONFLICT (id) DO UPDATE SET position = EXCLUDED.position, follow_up = EXCLUDED.follow_up,
         files = EXCLUDED.files, library_id = EXCLUDED.library_id, answer = EXCLUDED.answer,
         sources = EXCLUDED.sources, off_topic = EXCLUDED.off_topic, from_library = EXCLUDED.from_library,
         edited_at = EXCLUDED.edited_at`,
      [
        a.id,
        thread.id,
        position,
        a.followUp ?? null,
        json(a.followUp ? a.files || [] : []),
        a.libraryId ?? null,
        a.answer,
        json(a.sources || []),
        Boolean(a.offTopic),
        Boolean(a.fromLibrary),
        a.createdAt,
        a.editedAt ?? null,
      ]
    );
  }

  // Edits are few per answer: write them all again (Undo removes the last one).
  await tx.query("DELETE FROM answer_edits WHERE answer_id IN (SELECT id FROM answers WHERE thread_id = $1)", [thread.id]);
  for (const a of thread.answers) {
    for (const [i, e] of (a.edits || []).entries()) {
      await tx.query(
        `INSERT INTO answer_edits (answer_id, seq, start_offset, before_text, after_text, instruction, added_sources, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
        [a.id, i + 1, e.start, e.before, e.after, e.instruction ?? "", json(e.addedSources || []), e.createdAt]
      );
    }
  }
}

/**
 * Change one of this browser's threads: `change(thread)` edits the object (and returns what the
 * caller should get back, or null for "nothing changed"); the thread is then saved.
 * Returns null if the thread isn't there (or isn't this browser's).
 */
function withThread(clientId, id, change) {
  return transaction(async (tx) => {
    const thread = await loadThread(tx, clientId, id, { lock: true });
    if (!thread) return null;
    const result = await change(thread, tx);
    if (result === null) return null;
    thread.updatedAt = new Date().toISOString();
    await saveThread(tx, thread);
    return result;
  });
}

// Ids of every file this browser's history still shows (first questions' and follow-ups').
async function filesInUse(db, clientId) {
  const rows = await db.query(
    `SELECT f->>'id' AS id FROM threads t CROSS JOIN LATERAL jsonb_array_elements(t.files) f WHERE t.client_id = $1
     UNION
     SELECT f->>'id' FROM answers a JOIN threads t ON t.id = a.thread_id
       CROSS JOIN LATERAL jsonb_array_elements(a.files) f WHERE t.client_id = $1`,
    [clientId]
  );
  return new Set(rows.map((r) => r.id));
}

// Ids of the files attached to `removed` threads that nothing this browser still has shows, so the caller
// can delete the uploads themselves (index.js → files.js deleteFile).
const unusedFileIds = (removed, stillUsed) =>
  [...new Set(removed.flatMap((t) => threadFiles(t).map((f) => f.id)))].filter((id) => id && !stillUsed.has(id));

// ---------- answers ----------

// One stored answer, from what ask() / askFollowUp() returned. A follow-up keeps its own question
// and the files attached to it; the first question's files are kept on the thread.
function newAnswer(result, { followUp, files = [] } = {}, now = new Date().toISOString()) {
  return {
    id: crypto.randomUUID(), // so one answer can be changed later ("select a part → change it")
    ...(followUp ? { followUp } : {}),
    ...(followUp && files.length ? { files } : {}), // files attached to this follow-up
    libraryId: result.id ?? null, // null for off-topic replies and follow-ups (they aren't saved to the library)
    answer: result.answer,
    sources: result.sources || [],
    offTopic: Boolean(result.offTopic),
    fromLibrary: Boolean(result.fromLibrary),
    createdAt: now,
  };
}

/**
 * Where an edited question sits in a thread: the index of the answer that follows it.
 * The first question → 0 (its answer, and every "Another idea" after it, are replaced);
 * a follow-up → its own answer. Returns -1 if `answerId` doesn't start a question.
 */
export function questionIndex(thread, answerId) {
  const index = thread.answers.findIndex((a) => a.id === answerId);
  return index === 0 || thread.answers[index]?.followUp ? index : -1;
}

/**
 * "Edit the question and ask again": replace the answers from the edited question on with its new
 * answer. Only called once the new answer is written, so a failure never loses the old ones.
 * `question` is the new first question (index 0); `followUp` + `files` the new follow-up (index > 0).
 * Returns { thread, fileIds } (files only the removed answers had, to delete too), or null if the
 * thread or question isn't there any more.
 */
export function replaceFromQuestion(clientId, threadId, answerId, { question, followUp, files = [], result }) {
  return transaction(async (tx) => {
    const thread = await loadThread(tx, clientId, threadId, { lock: true });
    const index = thread ? questionIndex(thread, answerId) : -1;
    if (index < 0) return null;

    const before = structuredClone(thread);
    const now = new Date().toISOString();
    if (index === 0) thread.question = question;
    thread.answers = [...thread.answers.slice(0, index), newAnswer(result, { followUp, files }, now)];
    thread.updatedAt = now;
    await saveThread(tx, thread);

    // Files that only the removed answers showed (and nothing else of this browser) can go.
    return { thread, fileIds: unusedFileIds([before], await filesInUse(tx, clientId)) };
  });
}

/**
 * Record one answer the teacher was shown.
 * With the `threadId` of one of this browser's threads ("Another idea" or a follow-up), the answer is
 * added to it; otherwise a new thread is started. Returns the thread, or null for a follow-up whose
 * thread no longer exists (a follow-up never starts a thread of its own).
 *
 * @param {string} clientId  the browser's anonymous id
 * @param {object} ask       { threadId?, question, details, files: [{ id, name, kind, size, pages }], result, followUp? }
 *                           `result` is what ask() returned: { id, answer, sources, offTopic, fromLibrary }
 *                           `followUp` is the follow-up question, when this answers one; its `files`
 *                           (if any) are kept on that answer, the first question's on the thread
 */
export async function recordAnswer(clientId, { threadId, question, details = {}, files = [], result, followUp }) {
  const now = new Date().toISOString();
  const answer = newAnswer(result, { followUp, files }, now);

  if (threadId) {
    const thread = await withThread(clientId, threadId, (t) => {
      t.answers.push(answer);
      return t;
    });
    if (thread) return thread;
  }
  if (followUp) return null;

  const thread = {
    id: crypto.randomUUID(),
    clientId,
    question,
    details,
    files, // what the teacher attached: shown in the history and openable from there
    answers: [answer],
    createdAt: now,
    updatedAt: now,
  };
  await transaction((tx) => saveThread(tx, thread));
  return thread;
}

// What the browser gets: everything except the client id.
const publicThread = ({ clientId, ...rest }) => rest;

/**
 * This browser's history: pinned conversations first (the most recently pinned on top), then the rest,
 * most recently used first. Answers are left out (the list only needs a preview).
 */
export async function listHistory(clientId) {
  const rows = await query(
    `SELECT t.id, t.question, t.title, t.pinned_at, t.details, t.files, t.created_at, t.updated_at,
            count(a.id)::int AS answer_count, coalesce(bool_and(a.off_topic), true) AS off_topic
     FROM threads t LEFT JOIN answers a ON a.thread_id = t.id
     WHERE t.client_id = $1
     GROUP BY t.id
     ORDER BY t.pinned_at DESC NULLS LAST, t.updated_at DESC, t.created_at DESC`,
    [clientId]
  );
  return rows.map((r) => ({
    id: r.id,
    question: r.question,
    title: r.title ?? null,
    pinned: Boolean(r.pinned_at),
    details: r.details,
    files: r.files,
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
    answerCount: r.answer_count,
    offTopic: r.off_topic,
  }));
}

/** One thread with all its answers, or null if it isn't this browser's. */
export async function getThread(clientId, id) {
  const thread = await loadThread(plain, clientId, id);
  return thread ? publicThread(thread) : null;
}

// Find one answer in one of this browser's threads, change it with `change(answer)`, and save.
// Returns what `change` returned, or null if there's no such answer for this browser.
function changeAnswer(clientId, threadId, answerId, change) {
  return withThread(clientId, threadId, (thread) => {
    const answer = thread.answers.find((a) => a.id === answerId);
    return answer ? change(answer) : null;
  });
}

/**
 * Replace part of an answer with the rewritten text (revise.js applyEdit).
 * `edit` = { start, end, after, instruction, addedSources, original? }. Returns the updated answer, or
 * null (no such answer, or `original` no longer matches: the answer changed while Claude was writing).
 * The answer library is never changed: a teacher's edit is their own.
 */
export function reviseAnswer(clientId, threadId, answerId, { original, ...edit }) {
  return changeAnswer(clientId, threadId, answerId, (answer) => {
    if (original !== undefined && answer.answer.slice(edit.start, edit.end) !== original) return null;
    return { ...applyEdit(answer, edit) };
  });
}

/** Undo the latest change to an answer. Returns { answer, undone } or null if there's no such answer. */
export function undoEdit(clientId, threadId, answerId) {
  return changeAnswer(clientId, threadId, answerId, (answer) => {
    const undone = undoLastEdit(answer);
    return { answer: { ...answer }, undone };
  });
}

export const MAX_TITLE_CHARS = 100;

/**
 * Rename and/or pin one of this browser's conversations ("Rename" / "Pin" in the history panel).
 * `changes` = { title?, pinned? }: a title of "" (or only spaces) goes back to showing the question;
 * pinned true/false pins or unpins it. Neither changes updated_at, so the conversation keeps its place
 * in "Today", "Yesterday"… Returns { id, title, pinned }, or null if it isn't this browser's.
 */
export async function updateThread(clientId, id, { title, pinned } = {}) {
  if (typeof id !== "string" || typeof clientId !== "string") return null;
  const sets = [];
  const values = [id, clientId];
  if (title !== undefined) {
    const clean = String(title).replace(/\s+/g, " ").trim().slice(0, MAX_TITLE_CHARS);
    values.push(clean || null);
    sets.push(`title = $${values.length}`); // "$3": a placeholder, the title itself is sent separately
  }
  if (pinned !== undefined) sets.push(pinned ? "pinned_at = coalesce(pinned_at, now())" : "pinned_at = NULL");
  const [row] = await query(
    sets.length
      ? `UPDATE threads SET ${sets.join(", ")} WHERE id = $1 AND client_id = $2 RETURNING id, title, pinned_at`
      : "SELECT id, title, pinned_at FROM threads WHERE id = $1 AND client_id = $2",
    values
  );
  return row ? { id: row.id, title: row.title ?? null, pinned: Boolean(row.pinned_at) } : null;
}

/**
 * Remove a thread from this browser's history. The answers stay in JOD's answer library
 * (the library belongs to JOD; this only tidies the teacher's own list).
 * Returns { fileIds } (its attached files, to delete too) or null if it isn't this browser's.
 */
export function deleteThread(clientId, id) {
  return transaction(async (tx) => {
    const thread = await loadThread(tx, clientId, id, { lock: true });
    if (!thread) return null;
    await tx.query("DELETE FROM threads WHERE id = $1", [id]); // its answers and edits go with it
    return { fileIds: unusedFileIds([thread], await filesInUse(tx, clientId)) };
  });
}

/**
 * Remove ALL of this browser's history ("Clear history"). Other browsers' history and JOD's answer
 * library are untouched. Returns { deleted: how many questions, fileIds: their attached files }.
 */
export function clearHistory(clientId) {
  return transaction(async (tx) => {
    const fileIds = [...(await filesInUse(tx, clientId))].filter(Boolean);
    const deleted = await tx.query("DELETE FROM threads WHERE client_id = $1 RETURNING id", [clientId]);
    return { deleted: deleted.length, fileIds: deleted.length ? fileIds : [] };
  });
}

// ---------- moving old data in (scripts/import-json.js) ----------

/** Save a thread exactly as given (from the old history.json). Skips one that's already there. */
export function importThread(thread) {
  return transaction(async (tx) => {
    const [exists] = await tx.query("SELECT 1 FROM threads WHERE id = $1", [thread.id]);
    if (exists) return false;
    await saveThread(tx, thread);
    return true;
  });
}
