// Tests for the keyword half of the book search (BM25, src/retrieve.js): the same excerpts, order and scores
// as the slow way that counts every word again for each question. In-memory database, no API key.
// Run with:  npm test

import { test, after } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL = "pglite:memory";
process.env.EMBED_PROVIDER = "fake";

const { replaceAllChunks } = await import("../src/knowledge.js");
const { getChunks, keywordSearch, reloadIndex, tokenize } = await import("../src/retrieve.js");
const { closeDb } = await import("../src/db.js");
after(closeDb);

// The same scores worked out the slow, obvious way: count every word in every excerpt for every question.
function slowSearch(question, k) {
  const docs = getChunks().map((c) => tokenize(c.text));
  const average = docs.reduce((sum, d) => sum + d.length, 0) / docs.length;
  const words = [...new Set(tokenize(question))];
  return docs
    .map((doc, i) => {
      let score = 0;
      for (const word of words) {
        const tf = doc.filter((w) => w === word).length;
        const df = docs.filter((d) => d.includes(word)).length;
        const idf = Math.log(1 + (docs.length - df + 0.5) / (df + 0.5));
        score += (idf * tf * 2.5) / (tf + 1.5 * (0.25 + (0.75 * doc.length) / average));
      }
      return { text: getChunks()[i].text, score };
    })
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}

const VOCABULARY = "mask mirror tableau statue freeze circle voice whisper shadow puppet story climate animal role trust rhythm chorus stage constructor prototype".split(" ");
// Excerpts of 5 to 64 words, the same on every run.
const library = (count) =>
  Array.from({ length: count }, (_, i) => ({
    source: `Book ${i % 7}`,
    page: i + 1,
    text: Array.from({ length: 5 + ((i * 13) % 60) }, (_, w) => VOCABULARY[(i * 7 + w * w * (1 + (i % 5))) % VOCABULARY.length]).join(" "),
  }));

test("finds the same excerpts, order and scores as counting everything from scratch", async () => {
  await replaceAllChunks(library(300));
  await reloadIndex();
  const questions = ["mask", "A mirror game with masks and whispers", "puppets puppet PUPPET", "constructor prototype", "role of the chorus, on stage: trust!"];
  for (const question of questions) {
    const found = keywordSearch(question, 300);
    const expected = slowSearch(question, 300);
    assert.ok(expected.length > 0, question);
    assert.deepEqual(found.map((c) => c.text), expected.map((c) => c.text), question);
    found.forEach((c, i) => assert.ok(Math.abs(c.score - expected[i].score) < 1e-9, question));
    assert.deepEqual(keywordSearch(question, 5), found.slice(0, 5), "asking for fewer gives the first of the same list");
  }
});

test("words that aren't in the library, or only common words, find nothing", () => {
  assert.deepEqual(keywordSearch("zeppelin"), []);
  assert.deepEqual(keywordSearch("what can you give me"), []);
  assert.deepEqual(keywordSearch(""), []);
});

test("results carry the whole excerpt, and the index follows a change of books", async () => {
  await replaceAllChunks([{ source: "New Book", page: 3, text: "Zeppelin rides: the whole class hums like an engine while one child steers." }]);
  await reloadIndex();
  const [hit, ...rest] = keywordSearch("zeppelin");
  assert.equal(rest.length, 0);
  assert.equal(hit.source, "New Book");
  assert.equal(hit.page, 3);
  assert.ok(hit.key && hit.score > 0);
  assert.deepEqual(keywordSearch("mask"), [], "the old books are gone");
});
