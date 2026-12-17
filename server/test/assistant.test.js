// Tests for asking a question (assistant.js). Claude is replaced by a stub, so no API key or network is needed.
// Run with:  npm test

import { test, after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL = "pglite:memory"; // a real PostgreSQL (with pgvector) inside the test process
process.env.EMBED_PROVIDER = "fake";
process.env.ANTHROPIC_API_KEY = "test"; // never used: the stub below answers instead
const { Messages } = await import("@anthropic-ai/sdk/resources/beta/messages");
const { ask } = await import("../src/assistant.js");
const { allEntries } = await import("../src/library.js");
const { whenWritten } = await import("../src/vectorstore.js");
const { closeDb, query } = await import("../src/db.js");

// What happens while "Claude" writes its answer (a test can break the database here).
let whileWriting = async () => {};
mock.method(Messages.prototype, "stream", () => ({
  on() {},
  abort() {},
  async finalMessage() {
    await whileWriting();
    return { model: "stub", stop_reason: "end_turn", content: [{ type: "text", text: "A mirror game." }], usage: {} };
  },
}));

beforeEach(() => {
  whileWriting = async () => {};
});

after(async () => {
  await whenWritten();
  await closeDb();
});

test("a new answer is saved to the library and carries its id", async () => {
  const result = await ask("A mirror game for shy children");
  assert.equal(result.answer, "A mirror game.");
  assert.equal(result.fromLibrary, false);
  assert.deepEqual((await allEntries()).map((e) => e.id), [result.id]);
});

test("an answer is still returned when saving it to the library fails", async () => {
  const error = mock.method(console, "error", () => {});
  whileWriting = () => query("ALTER TABLE library_entries RENAME TO library_entries_gone");
  try {
    const result = await ask("A puppet show about the rainforest");
    assert.equal(result.answer, "A mirror game.");
    assert.equal(result.id, null); // not in the library, so it has no library id
    assert.equal(result.offTopic, false);
    assert.equal(error.mock.callCount(), 1); // and the failure is in the server's log
  } finally {
    error.mock.restore();
    await query("ALTER TABLE library_entries_gone RENAME TO library_entries");
  }
  assert.equal((await allEntries()).length, 1); // only the first test's answer
});
