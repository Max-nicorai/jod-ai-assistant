// Tests for the vector database (vectorstore.js) and hybrid search (retrieve.js).
// Offline: the "fake" embedder (word counts) stands in for the real model. Everything runs in a
// temporary folder; the real data/ and data/vectors/ are never touched.
// Run with:  npm test

import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "jod-vectors-"));
process.env.CHUNKS_FILE = path.join(TMP, "chunks.json");
process.env.VECTORS_DIR = path.join(TMP, "vectors");
process.env.EMBED_PROVIDER = "fake";
process.env.VECTOR_MIN_SCORE = "0.3";

const chunk = (source, page, text) => ({ source, page, text });
const BOOK = [
  chunk("Book A", 1, "Hot-seating: a student sits in the hot seat in role and the class asks questions."),
  chunk("Book A", 2, "Freeze frame: groups make a still image of a moment in the story, then thought-track."),
  chunk("Book B", 7, "Conscience alley: two lines of students whisper advice as a character walks between them."),
];
fs.writeFileSync(process.env.CHUNKS_FILE, "[]");

const knowledge = await import("../src/knowledge.js");
const retrieveMod = await import("../src/retrieve.js");
const vectors = await import("../src/vectorstore.js");
const lancedb = await import("@lancedb/lancedb");

after(() => fs.rmSync(TMP, { recursive: true, force: true }));

function useChunks(list) {
  const saved = knowledge.saveChunks(list);
  retrieveMod.loadIndex(saved);
  return saved;
}

test("every saved chunk gets a stable key from its book, page and text", () => {
  const [a] = knowledge.saveChunks([BOOK[0]]);
  const [b] = knowledge.saveChunks([BOOK[1], BOOK[0]]);
  assert.match(a.key, /^[0-9a-f]{40}$/);
  assert.notEqual(a.key, b.key);
  assert.equal(knowledge.saveChunks([BOOK[1], BOOK[0]])[1].key, a.key, "same chunk, other position: same key");
});

test("before any vectors exist, search still works by keyword", async () => {
  useChunks(BOOK);
  const hits = await retrieveMod.retrieve("hot seat questions in role", 2);
  assert.equal(hits[0].source, "Book A");
  assert.equal(hits[0].page, 1);
  assert.equal(hits[0].vectorRank, null);
  assert.equal(hits[0].bm25Rank, 1);
});

test("syncing embeds every chunk, then only what changed", async () => {
  const saved = useChunks(BOOK);
  assert.deepEqual(await vectors.syncChunkVectors(saved), { added: 3, removed: 0, total: 3 });
  assert.deepEqual(await vectors.syncChunkVectors(saved), { added: 0, removed: 0, total: 3 }, "nothing re-embedded");

  const changed = useChunks([...BOOK.slice(0, 2), chunk("Book C", 3, "Mantle of the expert: the class runs a company.")]);
  assert.deepEqual(await vectors.syncChunkVectors(changed), { added: 1, removed: 1, total: 3 });
  assert.equal((await vectors.stats()).chunks, 3);
});

test("hybrid search finds chunks by meaning and ranks hits from both searches first", async () => {
  const saved = useChunks(BOOK);
  await vectors.syncChunkVectors(saved);
  const hits = await retrieveMod.retrieve("conscience alley lines whisper advice", 3);
  assert.equal(hits[0].source, "Book B");
  assert.equal(hits[0].bm25Rank, 1);
  assert.equal(hits[0].vectorRank, 1);
  assert.ok(hits[0].similarity > 0.5);
});

test("vectors of chunks that were removed are never returned, even before the next sync", async () => {
  const saved = useChunks(BOOK);
  await vectors.syncChunkVectors(saved);
  useChunks(BOOK.slice(0, 2)); // Book B removed from chunks.json, its vector is still in LanceDB
  const hits = await retrieveMod.retrieve("conscience alley lines whisper advice", 3, { mode: "vector" });
  assert.ok(hits.every((h) => h.source !== "Book B"));
});

test("vectors made by another model are thrown away and rebuilt", async () => {
  const saved = useChunks(BOOK);
  const db = await lancedb.connect(process.env.VECTORS_DIR);
  await db.createTable("chunks", [{ key: "x", source: "old", page: 0, kind: "book", model: "some-old-model", vector: new Array(256).fill(0.1) }], {
    mode: "overwrite",
  });
  const result = await vectors.syncChunkVectors(saved);
  assert.deepEqual(result, { added: 3, removed: 0, total: 3 });
  const s = await vectors.stats();
  assert.equal(s.chunks, 3);
  assert.equal(s.model, "fake-256");
});

test("saved questions are only searched among the same class details", async () => {
  const embed = (await import("../src/embeddings.js")).embedQuestion;
  await vectors.upsertQuestion("q1", "curious|25|30|", await embed("warm up game for my class"));
  await vectors.upsertQuestion("q2", "seekers|||", await embed("warm up game for my class"));
  const hits = await vectors.searchQuestions(await embed("warm up game"), "curious|25|30|", 5);
  assert.deepEqual(
    hits.map((h) => h.id),
    ["q1"]
  );
  // Text typed by a teacher (the goal) can't break the filter: it's hashed, never put in the query.
  const odd = await vectors.searchQuestions(await embed("warm up"), "curious|25|30|it's a 'test' OR 1=1", 5);
  assert.equal(odd.length, 0);
});
