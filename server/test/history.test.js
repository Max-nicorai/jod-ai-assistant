// Tests for the question history (each browser's past questions). No API key needed.
// Run with:  npm test

import { test, after } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL = "pglite:memory"; // a real PostgreSQL inside the test process: no Docker needed
const history = await import("../src/history.js");
const { closeDb } = await import("../src/db.js");

after(() => closeDb());

const ANNA = "11111111-1111-4111-8111-111111111111"; // two browsers
const BEN = "22222222-2222-4222-8222-222222222222";

const result = (text, extra = {}) => ({
  id: crypto.randomUUID(),
  answer: text,
  sources: [{ ref: "S1", source: "Drama Structures", page: 12 }],
  offTopic: false,
  fromLibrary: false,
  ...extra,
});

test("asking a question starts a new history item with the answer and files", async () => {
  const files = [{ id: "f1", name: "poem.pdf", kind: "pdf", size: 1000, pages: 2 }];
  const t = (await history.recordAnswer(ANNA, {
    question: "A lesson from this poem",
    details: { age: "curious" },
    files,
    result: result("Idea one"),
  }));
  const saved = await history.getThread(ANNA, t.id);
  assert.equal(saved.question, "A lesson from this poem");
  assert.deepEqual(saved.files, files);
  assert.equal(saved.answers.length, 1);
  assert.equal(saved.answers[0].answer, "Idea one");
  assert.equal(saved.answers[0].sources[0].source, "Drama Structures");
  assert.equal(saved.clientId, undefined, "the browser id is never sent back");
});

test("'Another idea' adds the answer to the same history item", async () => {
  const t = await history.recordAnswer(ANNA, { question: "Warm-up game", result: result("First") });
  await history.recordAnswer(ANNA, { threadId: t.id, question: "Warm-up game", result: result("Second", { fromLibrary: true }) });
  const saved = await history.getThread(ANNA, t.id);
  assert.deepEqual(saved.answers.map((a) => a.answer), ["First", "Second"]);
  assert.equal(saved.answers[1].fromLibrary, true);
});

test("each browser sees only its own history", async () => {
  const t = await history.recordAnswer(BEN, { question: "Ben's question", result: result("Ben's answer") });
  assert.ok((await history.listHistory(BEN)).some((x) => x.id === t.id));
  assert.ok(!(await history.listHistory(ANNA)).some((x) => x.id === t.id));
  assert.equal(await history.getThread(ANNA, t.id), null);
});

test("another browser can't add answers to someone else's history item", async () => {
  const t = await history.recordAnswer(BEN, { question: "Mime session", result: result("Ben's idea") });
  const other = await history.recordAnswer(ANNA, { threadId: t.id, question: "Mime session", result: result("Anna's idea") });
  assert.notEqual(other.id, t.id, "Anna gets her own new item");
  assert.equal((await history.getThread(BEN, t.id)).answers.length, 1);
});

test("the list is newest first, with an answer count and no answer text", async () => {
  const older = await history.recordAnswer(ANNA, { question: "Older", result: result("a") });
  const newer = await history.recordAnswer(ANNA, { question: "Newer", result: result("b") });
  await history.recordAnswer(ANNA, { threadId: newer.id, question: "Newer", result: result("c") });
  const list = await history.listHistory(ANNA);
  assert.ok(list.findIndex((x) => x.id === newer.id) < list.findIndex((x) => x.id === older.id));
  const item = list.find((x) => x.id === newer.id);
  assert.equal(item.answerCount, 2);
  assert.equal(item.answers, undefined);
});

test("off-topic questions are kept in the history and marked", async () => {
  const t = (await history.recordAnswer(ANNA, {
    question: "Best pizza near me?",
    result: { id: null, answer: "I can only help with drama teaching.", sources: [], offTopic: true, fromLibrary: false },
  }));
  assert.equal((await history.listHistory(ANNA)).find((x) => x.id === t.id).offTopic, true);
  assert.equal((await history.getThread(ANNA, t.id)).answers[0].libraryId, null);
});

test("a browser can delete its own history item, but not someone else's", async () => {
  const t = await history.recordAnswer(BEN, { question: "To delete", result: result("x") });
  assert.equal(await history.deleteThread(ANNA, t.id), null);
  assert.ok(await history.getThread(BEN, t.id));
  assert.deepEqual(await history.deleteThread(BEN, t.id), { fileIds: [] });
  assert.equal(await history.getThread(BEN, t.id), null);
});

test("deleting a history item returns its attached files, so they can be deleted too", async () => {
  const files = [
    { id: "file-a", name: "poem.pdf", kind: "pdf" },
    { id: "file-b", name: "photo.png", kind: "image" },
  ];
  const t = await history.recordAnswer(BEN, { question: "Lesson from my files", files, result: result("x") });
  assert.deepEqual(await history.deleteThread(BEN, t.id), { fileIds: ["file-a", "file-b"] });
});

test("files attached to a follow-up are kept on that answer, and deleted with the history item", async () => {
  const t = await history.recordAnswer(BEN, { question: "Lesson plan", files: [{ id: "file-first", name: "a.pdf", kind: "pdf" }], result: result("x") });
  const photo = { id: "file-follow", name: "stage.png", kind: "image" };
  await history.recordAnswer(BEN, { threadId: t.id, followUp: "What about this photo?", files: [photo], result: result("y", { id: null }) });
  const saved = await history.getThread(BEN, t.id);
  assert.deepEqual(saved.files.map((f) => f.id), ["file-first"], "the first question's files stay on the thread");
  assert.deepEqual(saved.answers[1].files, [photo]);
  assert.equal(saved.answers[0].files, undefined);
  assert.deepEqual((await history.deleteThread(BEN, t.id)).fileIds, ["file-first", "file-follow"]);
});

test("editing the first question replaces every answer, and the question itself", async () => {
  const t = await history.recordAnswer(ANNA, { question: "Mime lesson", result: result("Plan A") });
  await history.recordAnswer(ANNA, { threadId: t.id, question: "Mime lesson", result: result("Plan B") }); // another idea
  await history.recordAnswer(ANNA, { threadId: t.id, followUp: "Shorter?", result: result("Short", { id: null }) });
  const first = (await history.getThread(ANNA, t.id)).answers[0];

  const { thread } = await history.replaceFromQuestion(ANNA, t.id, first.id, { question: "Mime lesson for 6-year-olds", result: result("New plan") });
  assert.equal(thread.question, "Mime lesson for 6-year-olds");
  assert.deepEqual(thread.answers.map((a) => a.answer), ["New plan"]);
  assert.notEqual(thread.answers[0].id, first.id, "a new answer, with a new id");
});

test("editing a follow-up keeps the answers before it and replaces it and everything after", async () => {
  const t = await history.recordAnswer(BEN, { question: "Voice lesson", files: [{ id: "file-v", name: "v.pdf", kind: "pdf" }], result: result("Plan") });
  await history.recordAnswer(BEN, { threadId: t.id, followUp: "What is hot-seating?", result: result("It means…", { id: null }) });
  const photo = { id: "file-photo", name: "stage.png", kind: "image" };
  await history.recordAnswer(BEN, { threadId: t.id, followUp: "And this photo?", files: [photo], result: result("A stage", { id: null }) });
  const [, followUp] = (await history.getThread(BEN, t.id)).answers;

  const saved = (await history.replaceFromQuestion(BEN, t.id, followUp.id, {
    question: "What is conscience alley?",
    followUp: "What is conscience alley?",
    result: result("Two lines…", { id: null }),
  }));
  assert.equal(saved.thread.question, "Voice lesson", "the first question is unchanged");
  assert.deepEqual(saved.thread.answers.map((a) => a.followUp ?? null), [null, "What is conscience alley?"]);
  assert.deepEqual(saved.fileIds, ["file-photo"], "only the removed follow-up's file can be deleted");
});

test("only the first question and follow-ups can be edited, and only by their own browser", async () => {
  const t = await history.recordAnswer(ANNA, { question: "Warm-up", result: result("A") });
  await history.recordAnswer(ANNA, { threadId: t.id, question: "Warm-up", result: result("B") }); // another idea
  const [first, idea] = (await history.getThread(ANNA, t.id)).answers;
  assert.equal(history.questionIndex(await history.getThread(ANNA, t.id), first.id), 0);
  assert.equal(history.questionIndex(await history.getThread(ANNA, t.id), idea.id), -1, "an 'Another idea' answer has no question of its own");
  assert.equal((await history.replaceFromQuestion(BEN, t.id, first.id, { question: "x", result: result("x") })), null);
  assert.equal((await history.replaceFromQuestion(ANNA, t.id, "no-such-answer", { question: "x", result: result("x") })), null);
});

test("a file another history item still shows is not deleted", async () => {
  const shared = { id: "file-shared", name: "notes.txt", kind: "text" };
  const a = await history.recordAnswer(BEN, { question: "First use", files: [shared], result: result("x") });
  const b = await history.recordAnswer(BEN, { question: "Second use", files: [shared], result: result("y") });
  assert.deepEqual((await history.deleteThread(BEN, a.id)).fileIds, [], "b still shows it");
  assert.deepEqual((await history.deleteThread(BEN, b.id)).fileIds, ["file-shared"], "now nothing does");
});

test("clearing history removes all of this browser's items and none of another's", async () => {
  const CARA = "33333333-3333-4333-8333-333333333333";
  await history.recordAnswer(CARA, { question: "One", files: [{ id: "file-c", name: "c.pdf", kind: "pdf" }], result: result("1") });
  await history.recordAnswer(CARA, { question: "Two", result: result("2") });
  const annaBefore = (await history.listHistory(ANNA)).length;
  assert.ok(annaBefore > 0);

  assert.deepEqual(await history.clearHistory(CARA), { deleted: 2, fileIds: ["file-c"] });
  assert.equal((await history.listHistory(CARA)).length, 0);
  assert.equal((await history.listHistory(ANNA)).length, annaBefore, "Anna's history is untouched");
});

test("clearing an empty history deletes nothing", async () => {
  assert.deepEqual(await history.clearHistory("44444444-4444-4444-8444-444444444444"), { deleted: 0, fileIds: [] });
});

test("a follow-up is added to its conversation, with the follow-up question", async () => {
  const t = await history.recordAnswer(ANNA, { question: "Voice lesson", result: result("Plan") });
  const same = (await history.recordAnswer(ANNA, {
    threadId: t.id,
    followUp: "What is hot-seating?",
    result: result("It means…", { id: null }),
  }));
  assert.equal(same.id, t.id);
  const saved = (await history.getThread(ANNA, t.id)).answers;
  assert.equal(saved.length, 2);
  assert.equal(saved[0].followUp, undefined);
  assert.equal(saved[1].followUp, "What is hot-seating?");
  assert.equal(saved[1].libraryId, null);
});

test("a follow-up never starts a new history item", async () => {
  const before = (await history.listHistory(ANNA)).length;
  assert.equal((await history.recordAnswer(ANNA, { threadId: "gone", followUp: "More?", result: result("x") })), null);
  assert.equal((await history.recordAnswer(BEN, { followUp: "More?", result: result("x") })), null);
  assert.equal((await history.listHistory(ANNA)).length, before);
});

test("every answer gets its own id", async () => {
  const t = await history.recordAnswer(ANNA, { question: "Ids", result: result("one") });
  await history.recordAnswer(ANNA, { threadId: t.id, followUp: "more?", result: result("two") });
  const ids = (await history.getThread(ANNA, t.id)).answers.map((a) => a.id);
  assert.equal(ids.length, 2);
  assert.ok(ids.every(Boolean));
  assert.notEqual(ids[0], ids[1]);
});

test("part of an answer can be changed and the change undone, only by its own browser", async () => {
  const t = await history.recordAnswer(ANNA, { question: "Change me", result: result("- Walk\n- Freeze") });
  const answerId = t.answers[0].id;
  const edit = { start: 0, end: 6, after: "- Walk slowly", instruction: "slower", addedSources: [], original: "- Walk" };

  assert.equal(await history.reviseAnswer(BEN, t.id, answerId, edit), null, "another browser can't change it");
  assert.equal(await history.reviseAnswer(ANNA, t.id, answerId, { ...edit, original: "- Run" }), null, "stale selection");

  const changed = await history.reviseAnswer(ANNA, t.id, answerId, edit);
  assert.equal(changed.answer, "- Walk slowly\n- Freeze");
  assert.equal((await history.getThread(ANNA, t.id)).answers[0].answer, "- Walk slowly\n- Freeze", "saved");

  assert.equal(await history.undoEdit(BEN, t.id, answerId), null);
  const undone = await history.undoEdit(ANNA, t.id, answerId);
  assert.equal(undone.undone, true);
  assert.equal(undone.answer.answer, "- Walk\n- Freeze");
  assert.equal((await history.undoEdit(ANNA, t.id, answerId)).undone, false, "nothing more to undo");
});

test("answers saved to one conversation at the same moment are all kept (no lost saves)", async () => {
  const t = await history.recordAnswer(ANNA, { question: "Busy conversation", result: result("first") });
  await Promise.all(
    ["a", "b", "c", "d", "e"].map((x) => history.recordAnswer(ANNA, { threadId: t.id, followUp: `More ${x}?`, result: result(x, { id: null }) }))
  );
  const saved = await history.getThread(ANNA, t.id);
  assert.equal(saved.answers.length, 6);
  assert.deepEqual(saved.answers.map((a) => a.answer).slice(1).sort(), ["a", "b", "c", "d", "e"]);
});

test("a made-up id finds nothing instead of failing", async () => {
  assert.equal(await history.getThread(ANNA, "not-a-real-id"), null);
  assert.equal(await history.deleteThread(ANNA, "x'; DROP TABLE threads; --"), null);
  assert.ok(Array.isArray(await history.listHistory(ANNA)), "the tables are still there");
});

// ---------- rename and pin (the history panel's ⋯ menu) ----------

test("a conversation can be renamed, and an empty name shows the question again", async () => {
  const me = crypto.randomUUID();
  const t = await history.recordAnswer(me, { question: "A lesson on masks for 8-year-olds", result: result("a") });
  assert.deepEqual(await history.updateThread(me, t.id, { title: "  Masks   lesson " }), { id: t.id, title: "Masks lesson", pinned: false });
  assert.equal((await history.listHistory(me))[0].title, "Masks lesson");
  assert.equal((await history.getThread(me, t.id)).title, "Masks lesson");
  assert.equal((await history.getThread(me, t.id)).question, "A lesson on masks for 8-year-olds", "the question itself is kept");
  assert.equal((await history.updateThread(me, t.id, { title: "   " })).title, null);
});

test("pinned conversations come first, the most recently pinned on top, and unpinning puts them back", async () => {
  const me = crypto.randomUUID();
  const a = await history.recordAnswer(me, { question: "Oldest", result: result("a") });
  const b = await history.recordAnswer(me, { question: "Middle", result: result("b") });
  const c = await history.recordAnswer(me, { question: "Newest", result: result("c") });
  const order = async () => (await history.listHistory(me)).map((x) => x.question);
  assert.deepEqual(await order(), ["Newest", "Middle", "Oldest"]);

  await history.updateThread(me, a.id, { pinned: true });
  await new Promise((r) => setTimeout(r, 5)); // pinned a moment later
  await history.updateThread(me, b.id, { pinned: true });
  assert.deepEqual(await order(), ["Middle", "Oldest", "Newest"]);
  assert.deepEqual((await history.listHistory(me)).map((x) => x.pinned), [true, true, false]);

  await history.updateThread(me, a.id, { pinned: true }); // pinning again keeps its place
  assert.deepEqual(await order(), ["Middle", "Oldest", "Newest"]);

  await history.updateThread(me, b.id, { pinned: false });
  await history.updateThread(me, a.id, { pinned: false });
  assert.deepEqual(await order(), ["Newest", "Middle", "Oldest"], "renaming/pinning doesn't change when it was last used");
  assert.ok(c);
});

test("renaming or pinning keeps working after new answers are added", async () => {
  const me = crypto.randomUUID();
  const t = await history.recordAnswer(me, { question: "Freeze frames", result: result("a") });
  await history.updateThread(me, t.id, { title: "My freeze frames", pinned: true });
  await history.recordAnswer(me, { threadId: t.id, followUp: "Shorter?", result: result("b") }); // saves the whole thread again
  const [item] = await history.listHistory(me);
  assert.equal(item.title, "My freeze frames");
  assert.equal(item.pinned, true);
});

test("a browser can't rename or pin someone else's conversation", async () => {
  const t = await history.recordAnswer(ANNA, { question: "Anna's question", result: result("a") });
  assert.equal(await history.updateThread(BEN, t.id, { title: "Hacked", pinned: true }), null);
  assert.equal(await history.updateThread(BEN, "' OR 1=1 --", { title: "x" }), null);
  const mine = await history.getThread(ANNA, t.id);
  assert.equal(mine.title, null);
  assert.equal(mine.pinned, false);
});
