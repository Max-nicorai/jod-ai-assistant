// The VECTOR DATABASE: LanceDB, running inside this Node process and saving to server/data/vectors/
// (no separate database server to install or run).
//
// Two tables:
//   chunks     one vector per book excerpt, found again by its `key` (see chunkKey in knowledge.js)
//   questions  one vector per saved answer's question (the answer library, library.js)
//
// data/chunks.json and the answer library (database) stay the source of truth. These tables are an INDEX over them
// that can be thrown away and rebuilt at any time (`npm run embed`). That's why syncing works by key:
// it adds vectors for new chunks, deletes vectors for chunks that are gone, and never re-embeds a chunk
// it already has. Search results whose key is no longer in chunks.json are ignored by retrieve.js.
//
// Every row also stores the model that made it. If EMBED_MODEL changes, the old vectors can't be
// compared with new ones, so the table is rebuilt.
//
// No ANN index is created: with a few thousand rows, an exact scan takes a few milliseconds. Add one
// (table.createIndex("vector")) only if the library grows past ~100,000 excerpts.

import crypto from "node:crypto";
import * as lancedb from "@lancedb/lancedb";
import { MODEL_ID, embedPassages } from "./embeddings.js";

const DIR = process.env.VECTORS_DIR || "data/vectors";
const CHUNKS = "chunks";
const QUESTIONS = "questions";
const DELETE_BATCH = 500; // keys per delete statement

let connection = null;
const db = () =>
  (connection ??= lancedb.connect(DIR).catch((err) => {
    connection = null;
    throw err;
  }));

// All writes run one after another, so a sync and a delete never interleave.
let writes = Promise.resolve();
function queueWrite(fn) {
  const run = writes.then(fn);
  writes = run.catch(() => {});
  return run;
}

/** Resolves when every queued write has finished (used by the tests and scripts). */
export const whenWritten = () => writes;

// Only our own hex ids and keys go into filters, never text a person typed.
const quoteList = (ids) => ids.map((id) => `'${String(id).replace(/[^a-zA-Z0-9-]/g, "")}'`).join(", ");
const hash = (text) => crypto.createHash("sha1").update(text).digest("hex");

async function openTable(name) {
  const conn = await db();
  return (await conn.tableNames()).includes(name) ? conn.openTable(name) : null;
}

// The table, or null if it doesn't exist yet. A table made by another model is dropped.
async function currentTable(name) {
  const table = await openTable(name);
  if (!table) return null;
  const [row] = await table.query().select(["model"]).limit(1).toArray();
  if (!row || row.model === MODEL_ID) return table;
  console.log(`Vectors: "${name}" was made with ${row.model}, rebuilding with ${MODEL_ID}`);
  await (await db()).dropTable(name);
  return null;
}

async function addRows(name, table, rows) {
  if (rows.length === 0) return table;
  if (table) {
    await table.add(rows);
    return table;
  }
  return (await db()).createTable(name, rows);
}

async function deleteIds(table, column, ids) {
  for (let i = 0; i < ids.length; i += DELETE_BATCH) {
    await table.delete(`${column} IN (${quoteList(ids.slice(i, i + DELETE_BATCH))})`);
  }
}

async function columnValues(table, column) {
  if (!table) return [];
  return (await table.query().select([column]).toArray()).map((r) => r[column]);
}

// ---------- book excerpts ----------

/**
 * Make the chunk vectors match the chunk list: embed new chunks, delete vectors of removed ones.
 * `chunks` can be a function, so a queued sync always uses the newest list.
 */
export function syncChunkVectors(chunks) {
  return queueWrite(async () => {
    const list = typeof chunks === "function" ? chunks() : chunks;
    let table = await currentTable(CHUNKS);
    const stored = new Set(await columnValues(table, "key"));
    const wanted = new Map(list.map((c) => [c.key, c]));

    const gone = [...stored].filter((key) => !wanted.has(key));
    const missing = [...wanted.values()].filter((c) => !stored.has(c.key));
    if (table && gone.length) await deleteIds(table, "key", gone);

    if (missing.length) {
      const vectors = await embedPassages(missing.map((c) => c.text));
      const rows = missing.map((c, i) => ({
        key: c.key,
        source: c.source,
        page: c.page ?? 0,
        kind: c.kind ?? "book",
        model: MODEL_ID,
        vector: vectors[i],
      }));
      table = await addRows(CHUNKS, table, rows);
    }
    return { added: missing.length, removed: gone.length, total: stored.size - gone.length + missing.length };
  });
}

/** The `k` excerpts closest in meaning to a query vector: [{ key, similarity }], best first. */
export async function searchChunks(vector, k) {
  const table = await openTable(CHUNKS);
  if (!table) return [];
  const rows = await table.search(vector).distanceType("cosine").select(["key", "_distance"]).limit(k).toArray();
  return rows.map((r) => ({ key: r.key, similarity: 1 - r._distance }));
}

// ---------- saved questions (the answer library) ----------

// Answers are only reused for the same class details, so each question is stored with a hash of them.
const detailsHash = (detailsKey) => hash(detailsKey);

/** Store (or replace) the vector of one saved answer's question. */
export function upsertQuestion(id, detailsKey, vector) {
  return queueWrite(async () => {
    let table = await currentTable(QUESTIONS);
    if (table) await deleteIds(table, "id", [id]);
    await addRows(QUESTIONS, table, [{ id, details: detailsHash(detailsKey), model: MODEL_ID, vector }]);
  });
}

/**
 * Make the question vectors match the answer library: embed questions that have no vector yet
 * (e.g. answers saved before embeddings existed), delete vectors of answers that are gone.
 * `entries` is [{ id, question, key }] (key = detailsKey).
 */
export function syncQuestionVectors(entries) {
  return queueWrite(async () => {
    let table = await currentTable(QUESTIONS);
    const stored = new Set(await columnValues(table, "id"));
    const wanted = new Set(entries.map((e) => e.id));
    const gone = [...stored].filter((id) => !wanted.has(id));
    const missing = entries.filter((e) => !stored.has(e.id));
    if (table && gone.length) await deleteIds(table, "id", gone);
    if (missing.length) {
      const vectors = await embedPassages(missing.map((e) => e.question));
      const rows = missing.map((e, i) => ({ id: e.id, details: detailsHash(e.key), model: MODEL_ID, vector: vectors[i] }));
      table = await addRows(QUESTIONS, table, rows);
    }
    return { added: missing.length, removed: gone.length, total: stored.size - gone.length + missing.length };
  });
}

/** Saved questions with the same class details, closest first: [{ id, similarity }]. */
export async function searchQuestions(vector, detailsKey, k) {
  const table = await openTable(QUESTIONS);
  if (!table) return [];
  const rows = await table
    .search(vector)
    .distanceType("cosine")
    .where(`details = '${detailsHash(detailsKey)}'`)
    .select(["id", "_distance"])
    .limit(k)
    .toArray();
  return rows.map((r) => ({ id: r.id, similarity: 1 - r._distance }));
}

// ---------- for startup logs ----------

export async function stats() {
  const count = async (name) => (await openTable(name))?.countRows() ?? 0;
  return { model: MODEL_ID, chunks: await count(CHUNKS), questions: await count(QUESTIONS) };
}
