// FOLLOW-UP QUESTIONS: turn a history thread back into a conversation Claude can continue.
//
// A teacher asks a question, reads the answer, then asks more about it ("make the warm-up shorter",
// "what is hot-seating?"). Claude remembers nothing between requests, so every follow-up sends the
// whole conversation so far, rebuilt from the teacher's history item (history.js):
//
//   user       class details + attached files + the first question
//   assistant  the first answer
//   user       "a different idea, please"        ← for each "Another idea"
//   assistant  that idea
//   user       files attached to it + <follow_up_question>   ← for each earlier follow-up
//   assistant  its answer
//   user       its files + fresh book excerpts + the NEW follow-up question      (added by assistant.js)
//
// Only the answers' text is replayed: the book excerpts that came with earlier questions aren't
// stored, so the first turn says so. This file has no API calls, so it can be tested offline.

// explanation here below
// It sends all the earlier messages, not just the last answer. That means the first question, the class details,
// any attached files, every earlier answer and every earlier follow-up.
// So if the teacher asks something about the first answer after three follow-ups, Claude still knows what they mean.
// New book excerpts are added too. Before asking Claude, the app also searches the JOD books again for the new question,
//  so the reply can use fresh, relevant material.

import { AGE_LEVELS } from "./library.js";

/** How many follow-ups one conversation can have. Each one resends the whole conversation, so this caps the cost. */
export const MAX_FOLLOW_UPS = 10;

/**
 * How many files one conversation can have in all (first question + follow-ups). Every follow-up
 * sends all of them to Claude again, and files are by far the most expensive part, so this caps the cost.
 */
export const MAX_FILES_PER_CONVERSATION = 6;

const ANOTHER_IDEA = "Please give me a clearly different idea for the same request.";

const ageLabel = (id) => AGE_LEVELS.find((a) => a.id === id)?.label || id;

/** The class details as lines for Claude, e.g. "Class size: 25 students" (empty ones left out). */
export function classDetailLines(details = {}) {
  return [
    details.age && `Age group / level: ${ageLabel(details.age)}`,
    details.classSize && `Class size: ${details.classSize} students`,
    details.minutes && `Time available: ${details.minutes} minutes`,
    details.goal && `Goal: ${details.goal}`,
  ].filter(Boolean);
}

/** How many follow-up questions a thread already has. */
export const followUpCount = (thread) => thread.answers.filter((a) => a.followUp).length;

/** Every file of a thread: the first question's, then each follow-up's, in order. */
export const threadFiles = (thread) => [...(thread.files || []), ...thread.answers.flatMap((a) => a.files || [])];

// The API rejects empty text blocks, so an empty answer is replaced with a short placeholder.
const textOf = (answer) => answer.answer?.trim() || "(no answer)";

// One user turn with the files attached to it: their content blocks first (Anthropic recommends
// documents before the question), then the text, which names them. Files that can't be sent any
// more (deleted since) are left out. With no files, the turn is plain text.
function withFiles(files = [], fileBlocks, text) {
  const sendable = files.filter((f) => fileBlocks.has(f.id));
  if (sendable.length === 0) return text;
  const names = sendable.map((f) => `"${f.name}"`).join(", ");
  const note = `<attached_files>\nThe teacher attached ${sendable.length} file(s) here, shown above this message: ${names}.\n</attached_files>`;
  return [...sendable.map((f) => fileBlocks.get(f.id)), { type: "text", text: `${note}\n\n${text}` }];
}

/**
 * The conversation so far, as Claude messages ([{ role, content }]), ending with Claude's latest answer.
 * `fileBlocks` maps a file id to its Claude content block (files.js toClaudeContent), for the files
 * attached to the first question (thread.files) and to follow-ups (answer.files); each file goes in
 * the turn it was attached to. The last answer is marked for prompt caching, so the next follow-up
 * in this conversation re-reads everything up to here from Anthropic's cache.
 */
export function buildConversation(thread, fileBlocks = new Map()) {
  const details = classDetailLines(thread.details);
  const firstQuestion = [
    "<note>This is an ongoing conversation. The JOD library excerpts that came with this first question aren't repeated here.</note>",
    details.length ? `<class_details>\n${details.join("\n")}\n</class_details>` : "",
    `<teacher_question>\n${thread.question}\n</teacher_question>`,
  ]
    .filter(Boolean)
    .join("\n\n");

  const messages = [{ role: "user", content: withFiles(thread.files, fileBlocks, firstQuestion) }];

  thread.answers.forEach((answer, index) => {
    if (index > 0) {
      const asked = answer.followUp
        ? withFiles(answer.files, fileBlocks, `<follow_up_question>\n${answer.followUp}\n</follow_up_question>`)
        : ANOTHER_IDEA;
      messages.push({ role: "user", content: asked });
    }
    messages.push({ role: "assistant", content: textOf(answer) });
  });

  // Cache everything up to the latest answer (it's the same prefix the next follow-up will send).
  const last = messages[messages.length - 1];
  last.content = [{ type: "text", text: last.content, cache_control: { type: "ephemeral" } }];
  return messages;
}

/** The new follow-up turn: the files attached to it (if any), fresh excerpts, then the question. */
export function followUpMessage(question, library, files = [], fileBlocks = new Map()) {
  const text = `<library_excerpts>\n${library}\n</library_excerpts>\n\n<follow_up_question>\n${question}\n</follow_up_question>`;
  return { role: "user", content: withFiles(files, fileBlocks, text) };
}
