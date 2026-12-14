// Tests for the answer library (FR5). No API key needed, and no model download: the vectors come from
// the offline "fake" embedder (word counts), so cosine behaves like shared key words here.
// Run with:  npm test

import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const VECTORS = fs.mkdtempSync(path.join(os.tmpdir(), "jod-lib-vectors-"));
process.env.DATABASE_URL = "pglite:memory"; // a real PostgreSQL inside the test process: no Docker needed
process.env.VECTORS_DIR = VECTORS;
process.env.EMBED_PROVIDER = "fake";
process.env.MATCH_THRESHOLD = "0.8"; // the fake embedder's cosine is a share of key words, not real meaning
const lib = await import("../src/library.js");
const vectors = await import("../src/vectorstore.js");

const { closeDb } = await import("../src/db.js");

after(async () => {
  await closeDb();
  fs.rmSync(VECTORS, { recursive: true, force: true });
});

const facial = "I need a quick activity based drama session plan focusing on facial expression.";
const curious = { age: "curious", classSize: "25", minutes: "30" };

// Save an answer and wait until its question is in the vector database.
async function add(question, details, answer = "An answer") {
  const entry = await lib.addEntry({ question, details, answer, sources: [], model: "test", origin: "teacher" });
  await new Promise((resolve) => setTimeout(resolve, 0)); // let the background embedding queue its write
  await vectors.whenWritten();
  return entry;
}

test("an identical question with the same class details is served from the library", async () => {
  const e = await add(facial, curious);
  const [match] = await lib.findMatches(facial, curious);
  assert.equal(match.id, e.id);
  assert.equal(match.matchedBy, "meaning", "matched through the vector database");
});

test("a similarly worded question also matches", async () => {
  const [match] = await lib.findMatches("Quick drama activity session plan on facial expressions?", curious);
  assert.ok(match, "expected a match for a reworded question");
});

test("an unrelated question does not match", async () => {
  assert.equal((await lib.findMatches("How do I teach voice modulation?", curious)).length, 0);
});

test("different class details do not match (answers are sized for a class)", async () => {
  assert.equal((await lib.findMatches(facial, { ...curious, age: "seekers" })).length, 0);
  assert.equal((await lib.findMatches(facial, { ...curious, minutes: "90" })).length, 0);
});

test("'show another idea' skips answers already seen", async () => {
  const second = await add(facial, curious, "A second idea");
  const first = (await lib.findMatches(facial, curious))[0];
  const next = (await lib.findMatches(facial, curious, [first.id]))[0];
  assert.ok(next && next.id !== first.id);
  assert.equal((await lib.findMatches(facial, curious, [first.id, second.id])).length, 0);
});

test("an answer with more 👎 than 👍 is no longer served", async () => {
  const e = await add("Give me a warm-up game to start my drama class.", {});
  await lib.recordFeedback(e.id, false, "too long");
  assert.equal((await lib.findMatches("Give me a warm-up game to start my drama class.", {})).length, 0);
  const saved = (await lib.allEntries()).find((x) => x.id === e.id);
  assert.equal(saved.comments[0].comment, "too long");
});

test("an answer removed by JOD is no longer served, and can be restored", async () => {
  const q = "How can I build confidence in shy students through drama?";
  const e = await add(q, {});
  await lib.setHidden(e.id, true);
  assert.equal((await lib.findMatches(q, {})).length, 0);
  await lib.setHidden(e.id, false);
  assert.equal((await lib.findMatches(q, {}))[0].id, e.id);
});

test("an answer saved a moment ago (not embedded yet) is still found by key words", async () => {
  const q = "How do I run a Mantle of the Expert session?";
  const e = await lib.addEntry({ question: q, details: { age: "wonders" }, answer: "x", sources: [], model: "test", origin: "teacher" });
  const [match] = await lib.findMatches(q, { age: "wonders" });
  assert.equal(match.id, e.id);
  assert.equal(match.matchedBy, "words");
  await new Promise((resolve) => setTimeout(resolve, 0));
  await vectors.whenWritten();
});

test("questions saved before embeddings existed get vectors on sync", async () => {
  const before = (await vectors.stats()).questions;
  const result = await lib.syncQuestionEmbeddings();
  assert.equal(result.added, 0, "everything saved through addEntry is embedded already");
  assert.equal(result.total, before);
  assert.equal(before, (await lib.allEntries()).length);
});

test("served count goes up each time an answer is reused", async () => {
  const q = "How do I run a Mantle of the Expert session?";
  const e = (await lib.findMatches(q, { age: "wonders" }))[0];
  await lib.recordServed(e.id);
  await lib.recordServed(e.id);
  assert.equal((await lib.allEntries()).find((x) => x.id === e.id).served, 2);
});

test("👍/👎 and served counts from many teachers at once are all counted", async () => {
  const e = await lib.addEntry({ question: "Counting test", details: { age: "adults" }, answer: "x", sources: [], model: "test", origin: "teacher" });
  await Promise.all([...Array(10)].map(() => lib.recordServed(e.id)));
  await Promise.all([lib.recordFeedback(e.id, true), lib.recordFeedback(e.id, true), lib.recordFeedback(e.id, false, "long")]);
  const saved = (await lib.allEntries()).find((x) => x.id === e.id);
  assert.equal(saved.served, 10);
  assert.equal(saved.up, 2);
  assert.equal(saved.down, 1);
  assert.equal(saved.comments[0].comment, "long");
});

test("several answers can be looked up by id at once (used by 'Another idea')", async () => {
  const a = await lib.addEntry({ question: "Lookup A", details: {}, answer: "a", sources: [], model: "test", origin: "teacher" });
  const b = await lib.addEntry({ question: "Lookup B", details: {}, answer: "b", sources: [], model: "test", origin: "teacher" });
  const found = await lib.entriesById([b.id, "no-such-id", a.id]);
  assert.deepEqual(found.map((e) => e.id), [b.id, a.id], "in the order asked, unknown ids left out");
});
