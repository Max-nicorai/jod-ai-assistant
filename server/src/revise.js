// CHANGING PART OF AN ANSWER ("select a part → change it").
//
// The teacher selects part of an answer on the Ask page; the browser snaps the selection to whole
// paragraphs / list items / headings and sends their position in the answer's Markdown
// ({ start, end }: character positions) plus what should change ("make it shorter").
// Claude rewrites only that part (assistant.js revisePart), and the history keeps the edited answer
// with a record of each change, so the last one can be undone (history.js).
//
// This file holds the parts with no API calls, so they can be tested offline.

import { classDetailLines } from "./conversation.js";

export const MAX_PART_CHARS = 6000; // a part bigger than this isn't "a part" any more
export const MAX_INSTRUCTION_CHARS = 500;
export const REVISE_EXCERPTS = 3; // fresh library excerpts sent with a change request

/** `text` with characters [start, end) replaced by `replacement`. */
export const spliceText = (text, start, end, replacement) => text.slice(0, start) + replacement + text.slice(end);

/** The highest [S#] number among an answer's sources (0 when none), so new ones can follow on. */
export const lastSourceNumber = (sources = []) =>
  sources.reduce((max, s) => Math.max(max, Number(/^S(\d+)$/.exec(s.ref)?.[1] || 0)), 0);

/** Number new excerpts after the existing sources (S6, S7, …), so the answer's [S1]–[S5] stay correct. */
export const numberExcerpts = (excerpts, after) => excerpts.map((e, i) => ({ ...e, ref: `S${after + i + 1}` }));

/** The new sources the rewritten part actually cites, as { ref, source, page }. */
export const citedSources = (text, numbered) =>
  numbered
    .filter((e) => new RegExp(`\\b${e.ref}\\b`).test(text))
    .map(({ ref, source, page }) => ({ ref, source, page }));

/** Claude's reply → just the replacement Markdown (drops a wrapping code fence or stray tags, if any). */
export function cleanReplacement(raw) {
  let text = (raw || "").trim();
  const fenced = /^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i.exec(text);
  if (fenced) text = fenced[1];
  return text.replace(/<\/?(selected_part|replacement)>/g, "").trim();
}

/** The message for Claude: the whole answer with the part marked, fresh excerpts, and the change wanted. */
export function revisePrompt({ thread, answerText, start, end, instruction, library }) {
  const details = classDetailLines(thread.details);
  return [
    details.length ? `<class_details>\n${details.join("\n")}\n</class_details>` : "",
    `<teacher_question>\n${thread.question}\n</teacher_question>`,
    `<answer>\n${answerText.slice(0, start)}<selected_part>${answerText.slice(start, end)}</selected_part>${answerText.slice(end)}\n</answer>`,
    `<library_excerpts>\n${library}\n</library_excerpts>`,
    `<change_request>\n${instruction}\n</change_request>`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * Apply a change to a stored answer (mutates it). `edit` = { start, end, after, instruction, addedSources }.
 * The old text is kept in `answer.edits`, so the change can be undone.
 */
export function applyEdit(answer, { start, end, after, instruction, addedSources = [] }, now = new Date().toISOString()) {
  const before = answer.answer.slice(start, end);
  answer.answer = spliceText(answer.answer, start, end, after);
  answer.sources = [...(answer.sources || []), ...addedSources];
  answer.edits = [...(answer.edits || []), { start, before, after, instruction, addedSources: addedSources.map((s) => s.ref), createdAt: now }];
  answer.editedAt = now;
  return answer;
}

/** Undo the latest change (mutates the answer). Returns false when there's nothing to undo. */
export function undoLastEdit(answer) {
  const edit = answer.edits?.at(-1);
  if (!edit) return false;
  answer.answer = spliceText(answer.answer, edit.start, edit.start + edit.after.length, edit.before);
  answer.sources = (answer.sources || []).filter((s) => !edit.addedSources.includes(s.ref));
  answer.edits = answer.edits.slice(0, -1);
  answer.editedAt = answer.edits.length ? answer.edits.at(-1).createdAt : null;
  return true;
}
