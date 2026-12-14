// Tests for follow-up questions: rebuilding a history thread as a conversation for Claude. No API key needed.
// Run with:  npm test

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_FILES_PER_CONVERSATION,
  MAX_FOLLOW_UPS,
  buildConversation,
  followUpCount,
  followUpMessage,
  threadFiles,
} from "../src/conversation.js";

const answer = (text, extra = {}) => ({ answer: text, sources: [], offTopic: false, fromLibrary: false, ...extra });

const thread = {
  id: "t1",
  question: "A 30-minute voice lesson",
  details: { age: "seekers", classSize: "25", minutes: "30", goal: "" },
  files: [],
  answers: [
    answer("Plan A"),
    answer("Plan B"), // "Another idea"
    answer("Hot-seating means…", { followUp: "What is hot-seating?" }),
  ],
};

test("a thread becomes alternating user / assistant turns, in the order the teacher saw them", () => {
  const messages = buildConversation(thread);
  assert.deepEqual(
    messages.map((m) => m.role),
    ["user", "assistant", "user", "assistant", "user", "assistant"]
  );
  assert.match(messages[0].content, /<teacher_question>\nA 30-minute voice lesson/);
  assert.match(messages[0].content, /Class size: 25 students/);
  assert.match(messages[0].content, /Seekers/); // level id shown as its label
  assert.equal(messages[1].content, "Plan A");
  assert.match(messages[2].content, /different idea/); // "Another idea"
  assert.match(messages[4].content, /<follow_up_question>\nWhat is hot-seating\?/);
});

test("the latest answer is marked for prompt caching", () => {
  const last = buildConversation(thread).at(-1);
  assert.equal(last.role, "assistant");
  assert.deepEqual(last.content, [{ type: "text", text: "Hot-seating means…", cache_control: { type: "ephemeral" } }]);
});

test("attached files go first in the first turn", () => {
  const withFile = { ...thread, files: [{ id: "f1", name: "poem.pdf" }] };
  const fileBlock = { type: "document", source: { type: "file", file_id: "file_1" } };
  const [first] = buildConversation(withFile, new Map([["f1", fileBlock]]));
  assert.equal(first.content[0], fileBlock);
  assert.equal(first.content[1].type, "text");
  assert.match(first.content[1].text, /"poem\.pdf"/);
});

test("a follow-up's files go in that follow-up's turn, not the first one", () => {
  const poem = { type: "document", source: { type: "file", file_id: "file_poem" } };
  const photo = { type: "image", source: { type: "base64", media_type: "image/png", data: "x" } };
  const withFiles = {
    ...thread,
    files: [{ id: "f1", name: "poem.pdf" }],
    answers: [
      answer("Plan A"),
      answer("It shows a stage…", { followUp: "What is in this photo?", files: [{ id: "f2", name: "stage.png" }] }),
    ],
  };
  const messages = buildConversation(withFiles, new Map([["f1", poem], ["f2", photo]]));
  assert.deepEqual(messages[0].content.slice(0, -1), [poem]);
  assert.deepEqual(messages[2].content.slice(0, -1), [photo]);
  assert.match(messages[2].content.at(-1).text, /"stage\.png"[\s\S]*<follow_up_question>\nWhat is in this photo\?/);
  assert.deepEqual(threadFiles(withFiles).map((f) => f.id), ["f1", "f2"]);
});

test("files that can't be sent any more (deleted) are left out, and the turn stays plain text", () => {
  const [first] = buildConversation({ ...thread, files: [{ id: "gone", name: "old.pdf" }] }, new Map());
  assert.equal(typeof first.content, "string");
  assert.doesNotMatch(first.content, /old\.pdf/);
});

test("the new follow-up turn can carry its own files, before the text", () => {
  const block = { type: "text", text: '<attached_file name="notes.txt">…</attached_file>' };
  const turn = followUpMessage("Use my notes", "[S1] …", [{ id: "n1", name: "notes.txt" }], new Map([["n1", block]]));
  assert.equal(turn.content[0], block);
  assert.match(turn.content[1].text, /"notes\.txt"[\s\S]*<follow_up_question>\nUse my notes/);
  assert.ok(MAX_FILES_PER_CONVERSATION >= 3);
});

test("an empty answer is replaced, because the API rejects empty text", () => {
  const messages = buildConversation({ ...thread, answers: [answer("   ")] });
  assert.equal(messages.at(-1).content[0].text, "(no answer)");
});

test("the new follow-up turn carries fresh excerpts and the question", () => {
  const turn = followUpMessage("Shorter warm-up?", "[S1] Drama Structures, p.12\nWarm-ups…");
  assert.equal(turn.role, "user");
  assert.match(turn.content, /<library_excerpts>\n\[S1\] Drama Structures/);
  assert.match(turn.content, /<follow_up_question>\nShorter warm-up\?/);
});

test("follow-ups are counted, and there's a limit", () => {
  assert.equal(followUpCount(thread), 1);
  assert.ok(MAX_FOLLOW_UPS >= 5);
});
