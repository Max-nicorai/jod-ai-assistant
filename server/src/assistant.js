// The core "ask a question, get a JOD answer" logic.
//
//   question ──► 1. answer library: is there a saved answer that fits? → serve it (FR5)
//               (skipped when the teacher attached files: the answer must be about THEIR file)
//            ──► 2. otherwise retrieve() finds the best excerpts from JOD's books (keyword + meaning search)
//            ──► 3. send JOD instructions + attached files + excerpts + class details + question to Claude
//            ──► 4. save the new answer to the library, and return it
//
// Follow-up questions (askFollowUp, below) skip the library: they only make sense inside their
// conversation, so they're never served from it or saved to it.

import Anthropic from "@anthropic-ai/sdk";
import { retrieve, logRetrieval } from "./retrieve.js";
import { SYSTEM_PROMPT, OFF_TOPIC_REPLY } from "./prompt.js";
import { findMatches, addEntry, recordServed, entriesById } from "./library.js";
import { query } from "./db.js";
import { getFiles, searchHint, toClaudeContent } from "./files.js";
import { buildConversation, classDetailLines, followUpMessage, threadFiles } from "./conversation.js";
import { REVISE_EXCERPTS, citedSources, cleanReplacement, lastSourceNumber, numberExcerpts, revisePrompt } from "./revise.js";

// Settings come from the .env file (see .env.example).
const MODEL = process.env.MODEL || "claude-opus-5-5";
const EFFORT = process.env.EFFORT || "medium"; // low | medium | high: how hard the model thinks
const TOP_K = Number(process.env.TOP_K || 5); // how many library excerpts to send


// The client reads ANTHROPIC_API_KEY from the environment automatically.
const client = new Anthropic();

// The 5 excerpts as text for Claude, numbered S1–S5 so answers can cite them.
const formatExcerpts = (excerpts) =>
  excerpts.length
    ? excerpts.map((e, i) => `[S${i + 1}] ${e.source}${e.page ? `, p.${e.page}` : ""}\n${e.text}`).join("\n\n")
    : "(no matching excerpts found)";

const sourcesOf = (excerpts) => excerpts.map((e, i) => ({ ref: `S${i + 1}`, source: e.source, page: e.page }));

// Send JOD's instructions + the conversation to Claude, and wait for the whole answer.
// The answer is streamed: `onText(piece)` (optional) gets each piece of text as Claude writes it,
// so the teacher can start reading straight away (index.js passes it on to the browser).
// Streaming also means a long answer never hits the SDK's time limit for a single request.
// `signal` (optional): when it's aborted (the teacher pressed Stop or left), the request to Claude is
// cancelled at once, so Claude stops writing and we stop paying. It then throws a "stopped" error that
// carries the tokens counted so far (for the cost log).
async function callClaude(messages, { onText, signal, maxTokens = 16000 } = {}) {
  if (signal?.aborted) throw stoppedError();
  const stream = client.beta.messages.stream({
    model: MODEL,
    max_tokens: maxTokens,
    output_config: { effort: EFFORT },
    // If a safety filter wrongly declines a request, retry it automatically on a
    // fallback model instead of failing (Anthropic's server-side fallback feature).
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: SYSTEM_PROMPT,
    messages,
  });
  if (onText) stream.on("text", (piece) => onText(piece));
  const cancel = () => stream.abort();
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    return await stream.finalMessage(); // the complete answer, as one message
  } catch (err) {
    if (signal?.aborted) throw stoppedError(stream.currentMessage?.usage);
    throw err;
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
}

const stoppedError = (usage) => Object.assign(new Error("stopped by the teacher"), { stopped: true, usage });

// A stopped answer is still logged (with the tokens Claude had used so far), so the cost log stays complete.
const logIfStopped = (entry) => (err) => {
  if (err?.stopped) log({ ...entry, stopped: true, usage: err.usage });
  throw err;
};

// The "found" step: "Found 5 excerpts in Drama Structures and Drama Games".
function foundLabel(excerpts) {
  if (excerpts.length === 0) return "No matching book excerpts, so using JOD's approach";
  const books = [...new Set(excerpts.map((e) => e.source))];
  const names = books.length > 2 ? `${books.slice(0, 2).join(", ")} and ${books.length - 2} more` : books.join(" and ");
  return `Found ${excerpts.length} excerpt${excerpts.length === 1 ? "" : "s"} in ${names}`;
}

// Claude's reply as plain text (the fixed off-topic reply if it declined), and whether it's off-topic.
function readAnswer(response) {
  const answer =
    response.stop_reason === "refusal"
      ? OFF_TOPIC_REPLY
      : response.content
          .filter((block) => block.type === "text")
          .map((block) => block.text)
          .join("") // after a fallback partway through an answer, the next block carries on the same text
          .trim();
  return { answer, offTopic: answer.startsWith(OFF_TOPIC_REPLY.slice(0, 40)) };
}

// The thread's attached files as Claude content blocks (PDFs: uploaded to the Files API if not already).
async function fileBlocksFor(files) {
  if (files.length === 0) return [];
  try {
    const blocks = await Promise.all(files.map(toClaudeContent));
    // Prompt caching: mark the end of the files, so asking again about the same files (within ~5 minutes)
    // re-reads them from Anthropic's cache at about a tenth of the price, and faster.
    blocks[blocks.length - 1] = { ...blocks[blocks.length - 1], cache_control: { type: "ephemeral" } };
    return blocks;
  } catch (err) {
    throw Object.assign(err, { userMessage: "Your file couldn't be sent to the AI. Please try again in a moment." });
  }
}

// A conversation's files ({ id, name }) → Map(file id → Claude content block), for conversation.js.
// No cache marks here: a request may only have 4, and the conversation's own mark on the latest
// answer already covers every file sent before it.
async function conversationFileBlocks(files) {
  const records = await getFiles(files.map((f) => f.id));
  if (records.length === 0) return new Map();
  try {
    return new Map(await Promise.all(records.map(async (r) => [r.id, await toClaudeContent(r)])));
  } catch (err) {
    throw Object.assign(err, { userMessage: "Your file couldn't be sent to the AI. Please try again in a moment." });
  }
}

/**
 * Answer a teacher's question.
 * @param {string} question
 * @param {object} details  optional { age, classSize, minutes, goal } (FR2)
 * @param {object} options
 *   excludeIds - answers the teacher has already seen ("show another idea")
 *   fresh      - true = skip the library and always generate (used by the demo script)
 *   origin     - "teacher" or "seed": recorded on new library entries
 *   fileIds    - ids of files the teacher attached (see files.js)
 *   onText     - optional: called with each piece of a NEW answer as Claude writes it (streaming).
 *                Not called for answers from the library: those are sent whole, straight away.
 *   onStep     - optional: called with (key, label) as each step starts, for the progress checklist
 *   signal     - optional AbortSignal: aborted when the teacher stops the answer (see callClaude)
 */
export async function ask(
  question,
  details = {},
  { excludeIds = [], fresh = false, origin = "teacher", fileIds = [], onText, onStep, signal } = {}
) {
  const step = (key, label) => onStep?.(key, label);
  const files = await getFiles(fileIds);

  // 1. Try the answer library first (not when files are attached: a saved answer can't know their file).
  if (!fresh && files.length === 0) {
    step("library", "Checking the JOD answer library");
    const [match] = await findMatches(question, details, excludeIds);
    if (match) {
      recordServed(match.id).catch((err) => console.warn(`Library: couldn't count a served answer (${err.message})`));
      console.log(
        `[library] served saved answer ${match.id} for "${question.slice(0, 80)}" ` +
          `(matched by ${match.matchedBy}: ${match.matchedBy === "meaning" ? "cos" : "words"} ${match.score.toFixed(3)}; no book search)`
      );
      log({ question, details, id: match.id, fromLibrary: true, matchedBy: match.matchedBy, matchScore: match.score });
      return {
        id: match.id,
        question,
        answer: match.answer,
        sources: match.sources,
        offTopic: false,
        fromLibrary: true,
      };
    }
  }

  // 2. Find the most relevant excerpts in JOD's books and class updates.
  //    With files attached, a bit of each file's text joins the search, so "make a lesson from this"
  //    still finds excerpts that match the file's topic.
  step("search", "Searching JOD's books");
  const searchText = [question, ...files.map(searchHint)].join(" ");
  const excerpts = await retrieve(searchText, TOP_K);
  logRetrieval(question, excerpts);
  step("found", foundLabel(excerpts));
  const library = formatExcerpts(excerpts);
  const detailLines = classDetailLines(details);

  // When the teacher asks for "another idea", tell Claude what they've already seen.
  const seen = excludeIds.length
    ? `<already_suggested>\nThe teacher has already seen the ideas below and wants a clearly DIFFERENT activity or approach (different pedagogy or conventions where possible):\n${await previousAnswerSummaries(excludeIds)}\n</already_suggested>`
    : "";

  const fileList = files.length
    ? `<attached_files>\nThe teacher attached ${files.length} file(s), shown above this message: ${files
        .map((f) => `"${f.name}"`)
        .join(", ")}.\n</attached_files>`
    : "";

  const userMessage = [
    `<library_excerpts>\n${library}\n</library_excerpts>`,
    fileList,
    detailLines.length ? `<class_details>\n${detailLines.join("\n")}\n</class_details>` : "",
    seen,
    `<teacher_question>\n${question}\n</teacher_question>`,
  ]
    .filter(Boolean)
    .join("\n\n");

  // Files go first (Anthropic recommends documents/images before the question), then our text.
  if (files.length) step("files", files.length === 1 ? "Reading your file" : `Reading your ${files.length} files`);
  const fileBlocks = await fileBlocksFor(files);
  const content = fileBlocks.length ? [...fileBlocks, { type: "text", text: userMessage }] : userMessage;

  // 3. Ask Claude.
  step("write", excludeIds.length ? "Planning a different idea" : "Planning your lesson");
  const response = await callClaude([{ role: "user", content }], { onText, signal }).catch(
    logIfStopped({ question, details, fromLibrary: false })
  );
  const { answer, offTopic } = readAnswer(response);
  const sources = sourcesOf(excerpts);

  // 4. Save on-topic answers to the library so it grows from real questions.
  //    (Answers built on attached files are saved for review and feedback, but never reused.)
  //    A failed save must never lose the answer, which is written and paid for: it's only missing from the
  //    library then (id = null).
  const attached = files.map((f) => ({ id: f.id, name: f.name, kind: f.kind }));
  let id = null;
  if (!offTopic) {
    try {
      id = (await addEntry({ question, details, answer, sources, model: response.model, origin, files: attached })).id;
    } catch (err) {
      console.error(`Library: couldn't save the answer to "${question.slice(0, 80)}" (${err.message})`);
    }
  }
  log({
    question,
    details,
    id,
    fromLibrary: false,
    offTopic,
    fileIds: attached.map((f) => f.id),
    // which search found each excerpt (rank 1 = first, null = not found by it): for tuning retrieval later
    excerpts: excerpts.map((e) => ({ key: e.key, bm25Rank: e.bm25Rank, vectorRank: e.vectorRank })),
    usage: response.usage,
  });

  return { id, question, answer, sources, offTopic, fromLibrary: false, files: attached };
}

/**
 * Answer a follow-up question inside a conversation the teacher already has (one history thread).
 * Claude gets the conversation so far (conversation.js) plus fresh book excerpts for the follow-up.
 * Never served from or saved to the answer library: the answer only makes sense in this conversation.
 *
 * @param {object} thread    the history thread (history.js getThread): question, details, files, answers
 * @param {string} question  the follow-up, e.g. "Can you make the warm-up shorter?"
 * @param {object} options   { fileIds, onText, onStep, signal }: files attached to this follow-up (already
 *                           checked by index.js), a callback for each piece of the answer as it's written
 *                           (streaming), one for each progress step, and the Stop signal (see ask)
 */
export async function askFollowUp(thread, question, { fileIds = [], onText, onStep, signal } = {}) {
  const step = (key, label) => onStep?.(key, label);
  const newFiles = await getFiles(fileIds);
  const attached = newFiles.map((f) => ({ id: f.id, name: f.name, kind: f.kind }));

  // A follow-up is often short ("and for 6-year-olds?"), so the first question joins the search
  // to keep the excerpts on the conversation's topic. New files add a bit of their text too.
  step("search", "Searching JOD's books");
  const excerpts = await retrieve([question, thread.question, ...newFiles.map(searchHint)].join(" "), TOP_K);
  logRetrieval(question, excerpts);
  step("found", foundLabel(excerpts));

  // Every file of the conversation (earlier ones and this follow-up's), each sent in its own turn.
  // Files deleted since are left out (getFiles skips them).
  const conversationFiles = [...threadFiles(thread), ...attached];
  if (conversationFiles.length) step("files", "Reading the conversation's files");
  const fileBlocks = await conversationFileBlocks(conversationFiles);
  const messages = [
    ...buildConversation(thread, fileBlocks),
    followUpMessage(question, formatExcerpts(excerpts), attached, fileBlocks),
  ];
  step("write", "Writing your answer");
  const response = await callClaude(messages, { onText, signal }).catch(
    logIfStopped({ question, followUpOf: thread.id, fromLibrary: false })
  );
  const { answer, offTopic } = readAnswer(response);

  log({
    question,
    followUpOf: thread.id,
    fromLibrary: false,
    offTopic,
    turns: messages.length,
    fileIds: attached.map((f) => f.id),
    excerpts: excerpts.map((e) => ({ key: e.key, bm25Rank: e.bm25Rank, vectorRank: e.vectorRank })),
    usage: response.usage,
  });

  return { id: null, question, answer, sources: sourcesOf(excerpts), offTopic, fromLibrary: false, files: attached };
}

/**
 * Rewrite one part of an answer the teacher selected ("make this shorter"). Claude sees the whole
 * answer with the part marked, plus a few fresh excerpts numbered after the answer's own sources
 * (S6, S7, …), and returns only the new text for that part (see revise.js and rule 11 in prompt.js).
 *
 * @param {object} thread   the history thread (for the question and class details)
 * @param {object} answer   the stored answer being changed
 * @param {object} part     { start, end, instruction }: positions in answer.answer, and what to change
 * @returns {{ after: string, addedSources: object[] }} the new text, and the new sources it cites
 */
export async function revisePart(thread, answer, { start, end, instruction }, { onText, onStep, signal } = {}) {
  const step = (key, label) => onStep?.(key, label);
  const selected = answer.answer.slice(start, end);
  step("search", "Searching JOD's books");
  const excerpts = numberExcerpts(await retrieve(`${instruction} ${selected}`, REVISE_EXCERPTS), lastSourceNumber(answer.sources));
  logRetrieval(instruction, excerpts);

  const message = revisePrompt({ thread, answerText: answer.answer, start, end, instruction, library: formatExcerptsAs(excerpts) });
  step("write", "Changing the highlighted part");
  const response = await callClaude([{ role: "user", content: message }], { onText, signal, maxTokens: 4000 }).catch(
    logIfStopped({ type: "revise", question: instruction, reviseOf: { threadId: thread.id, answerId: answer.id, chars: end - start } })
  );
  const { answer: text, offTopic } = readAnswer(response);
  if (offTopic) throw Object.assign(new Error("off-topic change request"), { userMessage: OFF_TOPIC_REPLY });

  const after = cleanReplacement(text);
  if (!after) throw Object.assign(new Error("empty replacement"), { userMessage: "Couldn't change this part. Please try again." });
  const addedSources = citedSources(after, excerpts);

  log({
    type: "revise",
    question: instruction,
    reviseOf: { threadId: thread.id, answerId: answer.id, chars: end - start },
    excerpts: excerpts.map((e) => ({ key: e.key, bm25Rank: e.bm25Rank, vectorRank: e.vectorRank })),
    usage: response.usage,
  });
  return { after, addedSources };
}

// Excerpts that already carry their own [S#] ref (used when changing part of an answer).
const formatExcerptsAs = (excerpts) =>
  excerpts.length
    ? excerpts.map((e) => `[${e.ref}] ${e.source}${e.page ? `, p.${e.page}` : ""}\n${e.text}`).join("\n\n")
    : "(no matching excerpts found)";

// Short summaries (first lines) of answers the teacher already saw.
async function previousAnswerSummaries(ids) {
  return (await entriesById(ids))
    .map((e, i) => `${i + 1}. ${e.answer.slice(0, 400).replace(/\s+/g, " ")}…`)
    .join("\n");
}

// Log every request (question, served from library or not) for reviewing how the tool is used and what
// it costs: database table "requests" (the tokens get their own columns, for reports). Never waits and
// never fails the answer: a log that couldn't be saved is only a warning.
function log(entry) {
  const usage = entry.usage || {};
  const kind = entry.reviseOf ? "revise" : entry.followUpOf ? "follow-up" : entry.fromLibrary ? "library" : "ask";
  query(
    `INSERT INTO requests (kind, question, off_topic, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, entry)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
    [
      kind,
      entry.question ?? null,
      entry.offTopic ?? null,
      usage.input_tokens ?? null,
      usage.output_tokens ?? null,
      usage.cache_read_input_tokens ?? null,
      usage.cache_creation_input_tokens ?? null,
      JSON.stringify(entry),
    ]
  ).catch((err) => console.warn(`Couldn't save to the request log: ${err.message}`));
}

/**
 * The "generic AI" baseline for the demo: same model and question, but NO JOD
 * instructions and NO library. Shows what teachers get today from ChatGPT/Claude.
 */
export async function askGeneric(question) {
  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    output_config: { effort: EFFORT },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    messages: [{ role: "user", content: question }],
  });
  return {
    answer: response.content
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("\n")
      .trim(),
  };
}
