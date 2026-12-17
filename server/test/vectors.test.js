// Tests for the book excerpts in the database (knowledge.js), their vectors (vectorstore.js, pgvector)
// and hybrid search (retrieve.js).
// Offline: the "fake" embedder (word counts) stands in for the real model, and the database is an
// in-memory PostgreSQL with pgvector (PGlite). The real database is never touched.
// Run with:  npm test

import { test, after } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL = "pglite:memory";
process.env.EMBED_PROVIDER = "fake";
process.env.VECTOR_MIN_SCORE = "0.3";

const chunk = (source, page, text) => ({ source, page, text });
const BOOK = [
  chunk("Book A", 1, "Hot-seating: a student sits in the hot seat in role and the class asks questions."),
  chunk("Book A", 2, "Freeze frame: groups make a still image of a moment in the story, then thought-track."),
  chunk("Book B", 7, "Conscience alley: two lines of students whisper advice as a character walks between them."),
];

const knowledge = await import("../src/knowledge.js");
const retrieveMod = await import("../src/retrieve.js");
const vectors = await import("../src/vectorstore.js");
const { closeDb, query } = await import("../src/db.js");

after(() => closeDb());

// Make the library exactly these chunks and reload the keyword search.
async function useChunks(list) {
  await knowledge.replaceAllChunks(list);
  await retrieveMod.reloadIndex();
}

test("every saved chunk gets a stable key from its book, page and text", async () => {
  await knowledge.replaceAllChunks([BOOK[0]]);
  const [a] = await knowledge.readChunks();
  assert.match(a.key, /^[0-9a-f]{40}$/);
  assert.equal(a.id, 0);

  await knowledge.replaceAllChunks([BOOK[1], BOOK[0]]);
  const [b, a2] = await knowledge.readChunks();
  assert.notEqual(a.key, b.key);
  assert.equal(a2.key, a.key, "same chunk, other position: same key");
  assert.equal(a2.id, 1, "and its new position");
});

test("exact repeats are saved once", async () => {
  assert.equal(await knowledge.replaceAllChunks([BOOK[0], BOOK[0], BOOK[1]]), 2);
  assert.equal((await knowledge.readChunks()).length, 2);
});

test("before any vectors exist, search still works by keyword", async () => {
  await useChunks(BOOK);
  const hits = await retrieveMod.retrieve("hot seat questions in role", 2);
  assert.equal(hits[0].source, "Book A");
  assert.equal(hits[0].page, 1);
  assert.equal(hits[0].vectorRank, null);
  assert.equal(hits[0].bm25Rank, 1);
});

test("syncing embeds every chunk, then only what changed; a removed chunk takes its vector with it", async () => {
  await useChunks(BOOK);
  await vectors.clearVectors();
  assert.deepEqual(await vectors.syncChunkVectors(), { added: 3, total: 3 });
  assert.deepEqual(await vectors.syncChunkVectors(), { added: 0, total: 3 }, "nothing re-embedded");

  await useChunks([...BOOK.slice(0, 2), chunk("Book C", 3, "Mantle of the expert: the class runs a company.")]);
  assert.deepEqual(await vectors.syncChunkVectors(), { added: 1, total: 3 }, "only Book C is new; Book B's vector left with it");
  assert.equal((await vectors.stats()).chunks, 3);
});

test("saving one book again keeps the other books and the unchanged chunks' vectors", async () => {
  await useChunks(BOOK);
  await vectors.syncChunkVectors();
  await knowledge.replaceBookChunks("Book A", [BOOK[0], chunk("Book A", 3, "Teacher in role: the teacher becomes the mayor.")]);
  const sources = (await knowledge.readChunks()).map((c) => `${c.source} p.${c.page}`);
  assert.deepEqual(sources, ["Book B p.7", "Book A p.1", "Book A p.3"], "the book moves to the end");
  assert.deepEqual(await vectors.syncChunkVectors(), { added: 1, total: 3 }, "only the new page is embedded");

  await knowledge.replaceBookChunks("Book A", []);
  assert.deepEqual(
    (await knowledge.readChunks()).map((c) => c.source),
    ["Book B"],
    "no chunks = the book is taken out"
  );
});

test("hybrid search finds chunks by meaning and ranks hits from both searches first", async () => {
  await useChunks(BOOK);
  await vectors.syncChunkVectors();
  const hits = await retrieveMod.retrieve("conscience alley lines whisper advice", 3);
  assert.equal(hits[0].source, "Book B");
  assert.equal(hits[0].bm25Rank, 1);
  assert.equal(hits[0].vectorRank, 1);
  assert.ok(hits[0].similarity > 0.5);
});

test("chunks the keyword search hasn't loaded yet are never returned by the meaning search", async () => {
  await useChunks(BOOK.slice(0, 2));
  await knowledge.replaceAllChunks(BOOK); // Book B saved, but the index not reloaded yet
  await vectors.syncChunkVectors();
  const hits = await retrieveMod.retrieve("conscience alley lines whisper advice", 3, { mode: "vector" });
  assert.ok(hits.every((h) => h.source !== "Book B"));
});

test("vectors made by another model are ignored and made again", async () => {
  await useChunks(BOOK);
  await vectors.syncChunkVectors();
  await query("UPDATE chunks SET embedding_model = 'some-old-model'");
  assert.equal((await vectors.stats()).chunks, 0, "old vectors don't count");
  assert.deepEqual(await vectors.searchChunks(new Array(256).fill(0.1), 5), [], "and are never searched");

  assert.deepEqual(await vectors.syncChunkVectors(), { added: 3, total: 3 });
  const s = await vectors.stats();
  assert.equal(s.chunks, 3);
  assert.equal(s.model, "fake-256");
});

test("saved questions are only searched among the same class details", async () => {
  const lib = await import("../src/library.js");
  const embed = (await import("../src/embeddings.js")).embedQuestion;
  const save = (id, details) =>
    lib.saveEntry({ id, question: "warm up game for my class", details, answer: "An answer", sources: [] });
  await save("q1", { age: "curious", classSize: "25", minutes: "30" });
  await save("q2", { age: "seekers" });
  await vectors.upsertQuestion("q1", await embed("warm up game for my class"));
  await vectors.upsertQuestion("q2", await embed("warm up game for my class"));

  const hits = await vectors.searchQuestions(await embed("warm up game"), "curious|25|30|", 5);
  assert.deepEqual(
    hits.map((h) => h.id),
    ["q1"]
  );
  // Text typed by a teacher (the goal) can't break the search: it's a query parameter, never part of the SQL.
  const odd = await vectors.searchQuestions(await embed("warm up"), "curious|25|30|it's a 'test' OR 1=1", 5);
  assert.equal(odd.length, 0);
});
