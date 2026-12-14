// Tests for changing part of an answer (the pure helpers in revise.js). No API key needed.
// Run with:  npm test

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyEdit,
  citedSources,
  cleanReplacement,
  lastSourceNumber,
  numberExcerpts,
  revisePrompt,
  spliceText,
  undoLastEdit,
} from "../src/revise.js";

const ANSWER = "## Warm-up\n\n- Walk the space for 5 minutes [S1]\n- Freeze on the drum\n\n## Main\n\nHot-seating.";
const part = (text) => ({ start: ANSWER.indexOf(text), end: ANSWER.indexOf(text) + text.length });

test("splicing replaces exactly the given characters", () => {
  assert.equal(spliceText("abcdef", 2, 4, "XY Z"), "abXY Zef");
  assert.equal(spliceText("abc", 0, 3, ""), "");
});

test("new excerpts are numbered after the answer's own sources", () => {
  assert.equal(lastSourceNumber([{ ref: "S1" }, { ref: "S5" }, { ref: "S3" }]), 5);
  assert.equal(lastSourceNumber([]), 0);
  const numbered = numberExcerpts([{ source: "A" }, { source: "B" }], 5);
  assert.deepEqual(numbered.map((e) => e.ref), ["S6", "S7"]);
});

test("only the new sources the rewrite cites are kept", () => {
  const numbered = [
    { ref: "S6", source: "Drama Structures", page: 12, text: "…", key: "k1" },
    { ref: "S7", source: "Orientation", page: 3, text: "…", key: "k2" },
    { ref: "S16", source: "Other", page: 1, text: "…", key: "k3" },
  ];
  assert.deepEqual(citedSources("- A short walk [S6]", numbered), [{ ref: "S6", source: "Drama Structures", page: 12 }]);
  assert.deepEqual(citedSources("- Uses [S16] only", numbered).map((s) => s.ref), ["S16"], "S1 inside S16 doesn't count as S1");
  assert.deepEqual(citedSources("- nothing cited", numbered), []);
});

test("the reply is cleaned down to the replacement Markdown", () => {
  assert.equal(cleanReplacement("```markdown\n- Walk for 2 minutes\n```"), "- Walk for 2 minutes");
  assert.equal(cleanReplacement("<selected_part>- Walk</selected_part>\n"), "- Walk");
  assert.equal(cleanReplacement("  - Walk  "), "- Walk");
  assert.equal(cleanReplacement(""), "");
});

test("Claude sees the whole answer with the part marked, and the change wanted", () => {
  const { start, end } = part("- Freeze on the drum");
  const message = revisePrompt({
    thread: { question: "A warm-up for 8-year-olds", details: { classSize: "20" } },
    answerText: ANSWER,
    start,
    end,
    instruction: "make it calmer",
    library: "[S6] Drama Structures, p.12\nStillness…",
  });
  assert.match(message, /<selected_part>- Freeze on the drum<\/selected_part>/);
  assert.match(message, /Class size: 20 students/);
  assert.match(message, /<change_request>\nmake it calmer\n<\/change_request>/);
  assert.match(message, /\[S6\] Drama Structures/);
});

test("a change replaces only the part, and Undo puts it back", () => {
  const answer = { answer: ANSWER, sources: [{ ref: "S1", source: "Book", page: 1 }] };
  const { start, end } = part("- Freeze on the drum");
  applyEdit(answer, { start, end, after: "- Freeze slowly, like ice [S6]", instruction: "calmer", addedSources: [{ ref: "S6", source: "New", page: 2 }] });

  assert.equal(answer.answer, ANSWER.replace("- Freeze on the drum", "- Freeze slowly, like ice [S6]"));
  assert.deepEqual(answer.sources.map((s) => s.ref), ["S1", "S6"]);
  assert.equal(answer.edits.length, 1);
  assert.ok(answer.editedAt);

  assert.equal(undoLastEdit(answer), true);
  assert.equal(answer.answer, ANSWER);
  assert.deepEqual(answer.sources.map((s) => s.ref), ["S1"]);
  assert.equal(answer.edits.length, 0);
  assert.equal(answer.editedAt, null);
  assert.equal(undoLastEdit(answer), false, "nothing left to undo");
});

test("two changes are undone in reverse order", () => {
  const answer = { answer: ANSWER, sources: [] };
  let p = part("- Walk the space for 5 minutes [S1]");
  applyEdit(answer, { ...p, after: "- Walk for 2 minutes", instruction: "shorter" });
  const second = answer.answer.indexOf("Hot-seating.");
  applyEdit(answer, { start: second, end: second + "Hot-seating.".length, after: "Hot-seating, then a short reflection.", instruction: "more" });

  assert.match(answer.answer, /Walk for 2 minutes[\s\S]*short reflection/);
  undoLastEdit(answer);
  assert.match(answer.answer, /Walk for 2 minutes[\s\S]*Hot-seating\.$/);
  undoLastEdit(answer);
  assert.equal(answer.answer, ANSWER);
});
