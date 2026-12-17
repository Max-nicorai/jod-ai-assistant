// The MEANING-SEARCH VECTORS, stored in PostgreSQL with the pgvector extension (db.js), right next to
// the text they belong to:
//
//   chunks.embedding                     one vector per book excerpt (knowledge.js saves the excerpts)
//   library_entries.question_embedding   one vector per saved answer's question (the answer library, library.js)
//
// A new excerpt or saved answer starts with no vector; syncing embeds every row that has none (or one made
// by another model) and saves it. A row that's deleted takes its vector with it, so there is nothing to
// clean up. `npm run embed -- --fresh` (clearVectors) makes them all again.
//
// Every vector is stored with the model that made it (embedding_model). Searches only compare vectors of
// the current model (EMBED_MODEL), so after a model change the old ones are simply ignored until they've
// been made again: they're never mixed.
//
// Search uses pgvector's cosine distance (<=>); similarity = 1 − distance. No vector index: with a few
// thousand rows an exact search takes a few milliseconds (see migrations/003_books_and_vectors.sql).

import { query } from "./db.js";
import { MODEL_ID, embedPassages } from "./embeddings.js";

const BATCH = 64; // rows embedded and saved per round (keeps memory low on big libraries)

// pgvector reads a vector written as "[0.1,0.2,…]", which is what JSON gives for an array of numbers.
const toVector = (numbers) => JSON.stringify(numbers);

// Only these tables and columns are ever put into the SQL below (never text from a request).
const TARGETS = {
  chunks: { table: "chunks", id: "key", text: "text", vector: "embedding" },
  questions: { table: "library_entries", id: "id", text: "question", vector: "question_embedding" },
};

// All writes run one after another, so two syncs never embed the same rows at the same time.
let writes = Promise.resolve();
function queueWrite(fn) {
  const run = writes.then(fn);
  writes = run.catch(() => {});
  return run;
}

/** Resolves when every queued write has finished (used by the tests and scripts). */
export const whenWritten = () => writes;

// Embed every row of a target that has no vector from the current model. Returns how many were embedded.
async function embedMissing({ table, id, text, vector }) {
  let added = 0;
  for (;;) {
    const rows = await query(
      `SELECT ${id} AS id, ${text} AS text FROM ${table}
       WHERE embedding_model IS DISTINCT FROM $1 ORDER BY ${id} LIMIT ${BATCH}`,
      [MODEL_ID]
    );
    if (rows.length === 0) return added;
    const vectors = await embedPassages(rows.map((r) => r.text));
    const pairs = rows.map((r, i) => ({ id: r.id, v: toVector(vectors[i]) }));
    // A row deleted in the meantime simply isn't updated (and so isn't selected again).
    await query(
      `UPDATE ${table} AS t SET ${vector} = x.v::vector, embedding_model = $1
       FROM jsonb_to_recordset($2::jsonb) AS x(id text, v text) WHERE t.${id} = x.id`,
      [MODEL_ID, JSON.stringify(pairs)]
    );
    added += rows.length;
  }
}

const countEmbedded = async ({ table }) =>
  Number((await query(`SELECT count(*) AS n FROM ${table} WHERE embedding_model = $1`, [MODEL_ID]))[0].n);

// ---------- book excerpts ----------

/** Embed every excerpt that has no vector yet: { added, total }. */
export function syncChunkVectors() {
  return queueWrite(async () => {
    const added = await embedMissing(TARGETS.chunks);
    return { added, total: await countEmbedded(TARGETS.chunks) };
  });
}

/** The `k` excerpts closest in meaning to a query vector: [{ key, similarity }], best first. */
export async function searchChunks(vector, k) {
  const rows = await query(
    `SELECT key, 1 - (embedding <=> $1::vector) AS similarity FROM chunks
     WHERE embedding_model = $2 ORDER BY embedding <=> $1::vector LIMIT $3`,
    [toVector(vector), MODEL_ID, k]
  );
  return rows.map((r) => ({ key: r.key, similarity: Number(r.similarity) }));
}

// ---------- saved questions (the answer library) ----------

/** Store (or replace) the vector of one saved answer's question. */
export function upsertQuestion(id, vector) {
  return queueWrite(() =>
    query("UPDATE library_entries SET question_embedding = $2::vector, embedding_model = $3 WHERE id = $1", [
      id,
      toVector(vector),
      MODEL_ID,
    ])
  );
}

/** Embed every saved question that has no vector yet (e.g. answers saved before embeddings existed): { added, total }. */
export function syncQuestionVectors() {
  return queueWrite(async () => {
    const added = await embedMissing(TARGETS.questions);
    return { added, total: await countEmbedded(TARGETS.questions) };
  });
}

/** Saved questions with the same class details, closest first: [{ id, similarity }]. */
export async function searchQuestions(vector, detailsKey, k) {
  const rows = await query(
    `SELECT id, 1 - (question_embedding <=> $1::vector) AS similarity FROM library_entries
     WHERE details_key = $2 AND embedding_model = $3 ORDER BY question_embedding <=> $1::vector LIMIT $4`,
    [toVector(vector), detailsKey, MODEL_ID, k]
  );
  return rows.map((r) => ({ id: r.id, similarity: Number(r.similarity) }));
}

// ---------- rebuilding and startup logs ----------

/** Forget every vector, so the next sync makes them all again (`npm run embed -- --fresh`). */
export function clearVectors() {
  return queueWrite(async () => {
    for (const { table, vector } of Object.values(TARGETS)) {
      await query(`UPDATE ${table} SET ${vector} = NULL, embedding_model = NULL`);
    }
  });
}

export async function stats() {
  return { model: MODEL_ID, chunks: await countEmbedded(TARGETS.chunks), questions: await countEmbedded(TARGETS.questions) };
}
