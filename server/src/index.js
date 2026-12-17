// The backend server: the JSON API, plus the built React app (web/dist) when it exists.
//
//   POST /api/ask               { question, age?, classSize?, minutes?, goal?, excludeIds?, fileIds?, threadId? }
//                                                             -> answer (+ threadId: its place in the history)
//   POST /api/follow-up         { threadId, question, fileIds? } -> a follow-up (with optional new files) about that conversation
//                                                                (never from or into the answer library)
//   POST /api/revise            { threadId, answerId, start, end, original, instruction }
//                                                             -> change only that part of an answer (streams too)
//   POST /api/revise/undo       { threadId, answerId }        -> undo the latest change to that answer
//   POST /api/edit-question     { threadId, answerId, question } -> ask an edited question again: its new answer replaces
//                                                                that question's answer and everything after it (streams too)
//        Ask, follow-up and revise can stream: with "Accept: text/event-stream" the server first reports what it's
//        doing ("step" events: checking the library, searching the books…), then the answer arrives piece by piece
//        ("text" events), then the finished answer ("done"). Closing the request early (the Stop button) cancels the
//        AI call and saves nothing. See sse.js. Otherwise plain JSON.
//   POST /api/files            multipart form, field "file"  -> { id, name, kind, size, pages }
//   GET  /api/files/:id                                       -> open an attached file again (uploader only)
//   DELETE /api/files/:id                                     -> remove an attachment before asking
//   POST /api/feedback          { id, useful, comment? }      -> saved on the library entry (FR4)
//   GET  /api/history/:id/answers/:answerId/pdf               -> download one answer as a PDF (see pdf.js)
//   GET  /api/levels                                          -> JOD age levels for the dropdown
//   GET  /api/library                                         -> all saved answers (review page)
//   POST /api/library/:id/hide  { hidden }                    -> JOD removes/restores an answer
//   GET  /api/history                                         -> this browser's past questions (newest first)
//   GET  /api/history/:id                                     -> one past question with all its answers
//   PATCH  /api/history/:id     { title?, pinned? }           -> rename it ("" = show the question again) and/or pin it
//                                                                -> { id, title, pinned }
//   DELETE /api/history/:id                                   -> remove it (and its attached files) from this browser's history
//   DELETE /api/history                                       -> clear this browser's whole history -> { ok, deleted }
//   GET  /api/documents                                       -> the books the search uses (+ removed ones)
//   POST /api/documents         multipart form, field "file"  -> add a PDF: checked now, indexed in the background (202)
//   DELETE /api/documents/:file                               -> remove a book (moved to sources/removed/)
//   POST /api/documents/:file/restore                         -> put a removed book back
//   POST /api/documents/:file/reindex                         -> read a book again
//   DELETE /api/documents/removed/:file                       -> delete a removed book for good
//   GET  /api/documents/:file/file  (or /removed/:file/file)  -> the PDF itself, to read it in the browser
//
// Login: POST /api/auth/login { username, password } sets a session cookie; POST /api/auth/logout
// clears it; GET /api/auth/me -> { user } or { user: null }. Every other /api route needs that
// cookie (401 otherwise). One demo account from .env for now (see auth.js).
//
// History is still per browser: each browser gets an anonymous id in a cookie (see clientIdCookie
// below), so people sharing the demo account don't see each other's questions. When real accounts
// come (with the database), use the user's id instead.
//
// Run from the project root:
//   npm run dev     development: API on :3000, React on :5173 (open that one)
//   npm run build   then  npm start   → everything on http://localhost:3000

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import express from "express";
import { ask, askFollowUp, revisePart } from "./assistant.js";
import { answerPdf, pdfFileName } from "./pdf.js";
import { migrate } from "./db.js";
import { SESSION_COOKIE, SESSION_MS, checkCredentials, configuredAccount, createLoginLimiter, createSession, readSession } from "./auth.js";
import { MAX_FILES_PER_CONVERSATION, MAX_FOLLOW_UPS, followUpCount, threadFiles } from "./conversation.js";
import { sendAnswer as streamAnswer } from "./sse.js";
import { indexReady } from "./retrieve.js";
import { AGE_LEVELS, allEntries, recordFeedback, setHidden, syncQuestionEmbeddings } from "./library.js";
import { MODEL_ID as vectorModel, warmUp } from "./embeddings.js";
import { syncChunkVectors } from "./vectorstore.js";
import {
  LIMITS,
  UploadError,
  deleteFile,
  fileForClient,
  getFiles,
  publicInfo,
  receiveFile,
  registerUpload,
} from "./files.js";
import {
  clearHistory,
  deleteThread,
  getThread,
  listHistory,
  questionIndex,
  recordAnswer,
  replaceFromQuestion,
  reviseAnswer,
  undoEdit,
  updateThread,
  MAX_TITLE_CHARS,
} from "./history.js";
import { MAX_INSTRUCTION_CHARS, MAX_PART_CHARS } from "./revise.js";
import {
  DOC_LIMITS,
  DocumentError,
  addDocument,
  deleteRemovedDocument,
  listDocuments,
  receiveDocument,
  documentFile,
  reindexDocument,
  removeDocument,
  restoreDocument,
  resumeUnfinished,
} from "./documents.js";

const hasKey = Boolean(process.env.ANTHROPIC_API_KEY);
const MAX_QUESTION_CHARS = 2000; // same limit as the question box in the app

// What the teacher sees when asking the AI failed (the details go to the server log).
const aiErrorMessage = (err) =>
  err.userMessage ||
  (hasKey
    ? "Something went wrong talking to the AI. Check the server log."
    : "No API key set. Add ANTHROPIC_API_KEY to the .env file and restart the server.");

// Answer a question (already checked), streamed or as one JSON reply (see sse.js).
// `run({ onStep, onText, signal })` asks the AI and returns what to send at the end. `signal` is aborted
// when the teacher presses Stop or leaves the page: the AI call stops and nothing is saved.
const sendAnswer = (req, res, run) => streamAnswer(req, res, run, { errorMessage: aiErrorMessage });

const WEB_DIST = path.resolve("../web/dist"); // the React build (npm run build)

export const app = express(); // exported for the tests, which send it real requests (test/api-security.test.js)
// On the server every request comes through one proxy on the same machine (Caddy: deploy/setup-server.sh). Believe what it
// says about the visitor: their own address (or one person's wrong passwords would lock everyone out) and whether
// they came over https (or the cookies wouldn't be marked Secure). 1 = exactly one proxy; nothing changes without one.
app.set("trust proxy", 1);
app.use(express.json());

// ---------- anonymous browser id (for each teacher's own history) ----------
// Read from the "jod_client" cookie, or create one. httpOnly: page scripts can't read it.
// The cookie travels with every request, so links to files (GET /api/files/:id) work too.
const CLIENT_COOKIE = "jod_client";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

const readCookie = (req, name) => new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(req.headers.cookie || "")?.[1];

app.use("/api", function clientIdCookie(req, res, next) {
  const fromCookie = readCookie(req, CLIENT_COOKIE);
  const id = fromCookie && UUID.test(fromCookie) ? fromCookie : crypto.randomUUID();
  // Sent every time, so the year counts from the last visit.
  res.cookie(CLIENT_COOKIE, id, { httpOnly: true, sameSite: "lax", secure: req.secure, maxAge: ONE_YEAR_MS, path: "/" });
  req.clientId = id;
  next();
});

// ---------- login (one demo account from .env; see auth.js) ----------
// Everything under /api except these three needs a valid session cookie.
const loginLimiter = createLoginLimiter();
const sessionCookieOptions = (req) => ({ httpOnly: true, sameSite: "lax", secure: req.secure, path: "/" });

app.post("/api/auth/login", (req, res) => {
  const wait = loginLimiter.waitMinutes(req.ip);
  if (wait > 0) {
    return res.status(429).json({ error: `Too many wrong tries. Please wait ${wait} minute${wait === 1 ? "" : "s"} and try again.` });
  }
  if (!configuredAccount()) {
    return res.status(503).json({ error: "Login isn't set up on the server yet (AUTH_USERNAME and AUTH_PASSWORD in .env)." });
  }
  const { username, password } = req.body || {};
  const user = checkCredentials(username, password);
  if (!user) {
    loginLimiter.failed(req.ip);
    return res.status(401).json({ error: "Wrong username or password." });
  }
  loginLimiter.succeeded(req.ip);
  res.cookie(SESSION_COOKIE, createSession(user), { ...sessionCookieOptions(req), maxAge: SESSION_MS });
  res.json({ user });
});

app.post("/api/auth/logout", (req, res) => {
  res.clearCookie(SESSION_COOKIE, sessionCookieOptions(req));
  res.status(204).end();
});

// Who is logged in: { user } or { user: null } (not an error, so the app can simply show the login page).
app.get("/api/auth/me", (req, res) => {
  res.json({ user: readSession(readCookie(req, SESSION_COOKIE)) });
});

app.use("/api", function requireLogin(req, res, next) {
  const user = readSession(readCookie(req, SESSION_COOKIE));
  if (!user) return res.status(401).json({ error: "Your session has ended. Please log in again." });
  req.user = user;
  next();
});

app.post("/api/ask", async (req, res) => {
  const { question, age, classSize, minutes, goal, excludeIds, fileIds, threadId } = req.body || {};
  if (!question || !question.trim()) {
    return res.status(400).json({ error: "Please type a question." });
  }
  const ids = Array.isArray(fileIds) ? fileIds : [];
  if (ids.length > LIMITS.maxFilesPerQuestion) {
    return res.status(400).json({ error: `You can attach up to ${LIMITS.maxFilesPerQuestion} files.` });
  }
  // Only this browser's own uploads can be attached.
  const askFiles = (await getFiles(ids)).filter((f) => f.clientId === req.clientId);
  if (askFiles.length !== ids.length) {
    return res.status(400).json({ error: "An attached file wasn't found. Please attach it again." });
  }
  const details = { age, classSize, minutes, goal };
  await sendAnswer(req, res, async ({ onStep, onText, signal }) => {
    const result = await ask(question.trim(), details, {
      excludeIds: Array.isArray(excludeIds) ? excludeIds : [],
      fileIds: ids,
      onStep,
      onText,
      signal,
    });
    // Keep a copy in this browser's history. "Another idea" sends the threadId back, so its
    // answers join the same history item. A history failure must never lose the answer itself.
    let thread = null;
    try {
      thread = await recordAnswer(req.clientId, {
        threadId: typeof threadId === "string" ? threadId : null,
        question: question.trim(),
        details,
        files: askFiles.map(publicInfo),
        result,
      });
    } catch (err) {
      console.error("Couldn't save to history:", err);
    }
    return { ...result, threadId: thread?.id ?? null, answerId: thread?.answers.at(-1)?.id ?? null };
  });
});

// A follow-up question about an answer the teacher already got. The conversation is rebuilt from
// this browser's history item, so only its own conversations can be continued.
app.post("/api/follow-up", async (req, res) => {
  const { threadId, question, fileIds } = req.body || {};
  const text = typeof question === "string" ? question.trim() : "";
  if (!text) return res.status(400).json({ error: "Please type a question." });
  if (text.length > MAX_QUESTION_CHARS) {
    return res.status(400).json({ error: "Please keep the question under 2,000 characters." });
  }
  const ids = Array.isArray(fileIds) ? fileIds : [];
  if (ids.length > LIMITS.maxFilesPerQuestion) {
    return res.status(400).json({ error: `You can attach up to ${LIMITS.maxFilesPerQuestion} files.` });
  }
  // Only this browser's own uploads can be attached.
  const files = (await getFiles(ids)).filter((f) => f.clientId === req.clientId);
  if (files.length !== ids.length) {
    return res.status(400).json({ error: "An attached file wasn't found. Please attach it again." });
  }
  const thread = typeof threadId === "string" ? await getThread(req.clientId, threadId) : null;
  if (!thread) {
    return res.status(404).json({ error: "This conversation isn't in your history any more. Please ask your question again." });
  }
  if (followUpCount(thread) >= MAX_FOLLOW_UPS) {
    return res.status(400).json({
      error: `This conversation has reached ${MAX_FOLLOW_UPS} follow-up questions. Please start a new question.`,
    });
  }
  // Every follow-up sends all the conversation's files again, so their number is capped.
  const filesSoFar = threadFiles(thread).length;
  if (files.length > 0 && filesSoFar + files.length > MAX_FILES_PER_CONVERSATION) {
    const left = Math.max(0, MAX_FILES_PER_CONVERSATION - filesSoFar);
    return res.status(400).json({
      error:
        left === 0
          ? `This conversation already has ${MAX_FILES_PER_CONVERSATION} files. Please start a new question to attach more.`
          : `This conversation can take ${left} more file${left === 1 ? "" : "s"}. Please remove some, or start a new question.`,
    });
  }
  await sendAnswer(req, res, async ({ onStep, onText, signal }) => {
    const result = await askFollowUp(thread, text, { fileIds: ids, onStep, onText, signal });
    let saved = null;
    try {
      saved = await recordAnswer(req.clientId, { threadId: thread.id, followUp: text, files: files.map(publicInfo), result });
    } catch (err) {
      console.error("Couldn't save to history:", err); // the answer is still sent
    }
    return { ...result, followUp: text, threadId: thread.id, answerId: saved?.answers.at(-1)?.id ?? null };
  });
});

// "Edit the question and ask again": any question of the conversation (the first one or a follow-up).
// Like editing a message in a chat, the new answer replaces that question's answer and everything
// after it. The old answers are only replaced once the new one is written. Streams like /api/ask.
app.post("/api/edit-question", async (req, res) => {
  const { threadId, answerId, question } = req.body || {};
  const text = typeof question === "string" ? question.trim() : "";
  if (!text) return res.status(400).json({ error: "Please type a question." });
  if (text.length > MAX_QUESTION_CHARS) {
    return res.status(400).json({ error: "Please keep the question under 2,000 characters." });
  }
  const thread = typeof threadId === "string" ? await getThread(req.clientId, threadId) : null;
  if (!thread) {
    return res.status(404).json({ error: "This conversation isn't in your history any more. Please ask your question again." });
  }
  const index = questionIndex(thread, answerId);
  if (index < 0) {
    return res.status(404).json({ error: "This question isn't in the conversation any more. Please reload the page." });
  }
  await sendAnswer(req, res, async ({ onStep, onText, signal }) => {
    // The question keeps its files (those not deleted since) and, for the first one, its class details.
    let result;
    let followUp = null;
    let files = [];
    if (index === 0) {
      const fileIds = (await getFiles((thread.files || []).map((f) => f.id))).map((f) => f.id);
      result = await ask(text, thread.details, { fileIds, onStep, onText, signal });
    } else {
      files = (await getFiles((thread.answers[index].files || []).map((f) => f.id))).map(publicInfo);
      const earlier = { ...thread, answers: thread.answers.slice(0, index) }; // the conversation before it
      result = await askFollowUp(earlier, text, { fileIds: files.map((f) => f.id), onStep, onText, signal });
      followUp = text;
    }
    let saved = null;
    try {
      saved = await replaceFromQuestion(req.clientId, thread.id, answerId, { question: text, followUp, files, result });
      if (saved) await deleteHistoryFiles(req.clientId, saved.fileIds); // files only the replaced answers had
    } catch (err) {
      console.error("Couldn't save to history:", err); // the answer is still sent
    }
    return {
      ...result,
      ...(followUp ? { followUp, files } : {}),
      threadId: thread.id,
      answerId: saved?.thread.answers.at(-1)?.id ?? null,
    };
  });
});

// Change one part of an answer the teacher selected ("make this shorter"); see revise.js.
// Streams like /api/ask; "done" carries the whole updated answer.
app.post("/api/revise", async (req, res) => {
  const { threadId, answerId, start, end, original, instruction } = req.body || {};
  const change = typeof instruction === "string" ? instruction.trim() : "";
  if (!change) return res.status(400).json({ error: "Please say how this part should change." });
  if (change.length > MAX_INSTRUCTION_CHARS) {
    return res.status(400).json({ error: `Please keep it under ${MAX_INSTRUCTION_CHARS} characters.` });
  }
  const thread = typeof threadId === "string" ? await getThread(req.clientId, threadId) : null;
  const answer = thread?.answers.find((a) => a.id === answerId);
  if (!answer || answer.offTopic) {
    return res.status(404).json({ error: "This answer isn't in your history any more." });
  }
  const valid = Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start < end && end <= answer.answer.length;
  if (!valid || answer.answer.slice(start, end) !== original) {
    return res.status(409).json({ error: "This answer has changed. Please select the part again." });
  }
  if (end - start > MAX_PART_CHARS) {
    return res.status(400).json({ error: "That's a big part. Please select a smaller part, or ask a follow-up question." });
  }

  await sendAnswer(req, res, async ({ onStep, onText, signal }) => {
    const { after, addedSources } = await revisePart(thread, answer, { start, end, instruction: change }, { onStep, onText, signal });
    const updated = await reviseAnswer(req.clientId, thread.id, answer.id, { start, end, after, instruction: change, addedSources, original });
    if (!updated) throw Object.assign(new Error("answer changed or vanished"), { userMessage: "This answer has changed. Please select the part again." });
    return { answerId: updated.id, threadId: thread.id, answer: updated.answer, sources: updated.sources, editCount: updated.edits.length };
  });
});

// Undo the latest change to an answer. Plain JSON.
app.post("/api/revise/undo", async (req, res) => {
  const { threadId, answerId } = req.body || {};
  const result = typeof threadId === "string" ? await undoEdit(req.clientId, threadId, answerId) : null;
  if (!result) return res.status(404).json({ error: "This answer isn't in your history any more." });
  if (!result.undone) return res.status(409).json({ error: "There's nothing to undo." });
  const { answer } = result;
  res.json({ answerId: answer.id, threadId, answer: answer.answer, sources: answer.sources, editCount: answer.edits.length });
});

// Upload one file. multer saves it to server/uploads/, then registerUpload() checks it.
app.post("/api/files", (req, res) => {
  receiveFile(req, res, async (err) => {
    try {
      if (err) {
        if (err.code === "LIMIT_FILE_SIZE") throw new UploadError(`Files must be under ${LIMITS.maxPdfBytes / 1024 / 1024} MB.`);
        throw err;
      }
      if (!req.file) throw new UploadError("No file received.");
      res.status(201).json(await registerUpload(req.file, req.clientId));
    } catch (e) {
      if (e instanceof UploadError || e?.name === "MulterError") return res.status(400).json({ error: e.message });
      console.error(e);
      res.status(500).json({ error: "The upload failed. Please try again." });
    }
  });
});

// Open an attached file again from the history. Only the browser that uploaded it gets it.
// PDFs, images and text open in the browser; Word files download.
app.get("/api/files/:id", async (req, res) => {
  const file = await fileForClient(req.clientId, req.params.id);
  if (!file) return res.status(404).json({ error: "This file isn't available any more." });
  const disposition = file.kind === "docx" ? "attachment" : "inline";
  res.set({
    "Content-Type": file.kind === "text" ? "text/plain; charset=utf-8" : file.mime, // text never renders as HTML
    "Content-Disposition": `${disposition}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
  });
  res.sendFile(file.filePath);
});

app.delete("/api/files/:id", async (req, res) => {
  if (!(await deleteFile(req.params.id, req.clientId))) return res.status(404).json({ error: "File not found." });
  res.json({ ok: true });
});

app.post("/api/feedback", async (req, res) => {
  const { id, useful, comment } = req.body || {};
  if (!id || typeof useful !== "boolean") {
    return res.status(400).json({ error: "id and useful (true/false) are required." });
  }
  const entry = await recordFeedback(id, useful, comment);
  if (!entry) return res.status(404).json({ error: "Answer not found." });
  res.json({ ok: true });
});

app.get("/api/levels", (req, res) => res.json(AGE_LEVELS));

app.get("/api/library", async (req, res) => res.json(await allEntries()));

app.post("/api/library/:id/hide", async (req, res) => {
  const entry = await setHidden(req.params.id, Boolean(req.body?.hidden));
  if (!entry) return res.status(404).json({ error: "Answer not found." });
  res.json({ ok: true });
});

// This browser's question history (no AI call: everything comes from the database).
app.get("/api/history", async (req, res) => res.json(await listHistory(req.clientId)));

app.get("/api/history/:id", async (req, res) => {
  const thread = await getThread(req.clientId, req.params.id);
  if (!thread) return res.status(404).json({ error: "This question isn't in your history." });
  res.json(thread);
});

// "Download PDF": one answer of a history item as a printable PDF (see pdf.js). Only for the browser
// that asked it, like the rest of the history. Off-topic replies have nothing to export.
app.get("/api/history/:id/answers/:answerId/pdf", async (req, res) => {
  const thread = await getThread(req.clientId, req.params.id);
  const answer = thread?.answers.find((a) => a.id === req.params.answerId);
  if (!answer) return res.status(404).json({ error: "This answer isn't in your history any more." });
  if (answer.offTopic) return res.status(400).json({ error: "This reply has no lesson to download." });

  const { age, classSize, minutes, goal } = thread.details || {};
  const level = AGE_LEVELS.find((l) => l.id === age)?.label || age;
  const files = answer.followUp ? answer.files || [] : thread.files || [];
  try {
    const pdf = await answerPdf({
      question: thread.question,
      followUp: answer.followUp,
      details: answer.followUp ? [] : [level, classSize && `${classSize} students`, minutes && `${minutes} min`, goal].filter(Boolean),
      files: files.map((f) => f.name),
      answer: answer.answer,
      sources: answer.sources,
      date: answer.editedAt || answer.createdAt,
    });
    const name = pdfFileName(answer.followUp || thread.question);
    res.set({
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${name.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "")}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Content-Length": pdf.length,
    });
    res.send(pdf);
  } catch (err) {
    console.error("Couldn't make the PDF:", err);
    res.status(500).json({ error: "Couldn't make the PDF. Please try again." });
  }
});

// Deleting history also deletes the files the teacher attached to those questions (our copy, the
// extracted text and the copy on Anthropic). The answers stay in JOD's answer library.
async function deleteHistoryFiles(clientId, fileIds) {
  for (const id of fileIds) {
    try {
      await deleteFile(id, clientId);
    } catch (err) {
      console.warn(`History: couldn't delete file ${id} (${err.message})`); // the history item is gone anyway
    }
  }
}

// Rename and/or pin a conversation in the history panel. Only this browser's own conversations.
app.patch("/api/history/:id", async (req, res) => {
  const { title, pinned } = req.body || {};
  if (title === undefined && pinned === undefined) return res.status(400).json({ error: "Nothing to change." });
  if (title !== undefined && typeof title !== "string") return res.status(400).json({ error: "The name must be text." });
  if (typeof title === "string" && title.trim().length > MAX_TITLE_CHARS) {
    return res.status(400).json({ error: `Please keep the name under ${MAX_TITLE_CHARS} characters.` });
  }
  if (pinned !== undefined && typeof pinned !== "boolean") return res.status(400).json({ error: "Pinned must be true or false." });
  const updated = await updateThread(req.clientId, req.params.id, { title, pinned });
  if (!updated) return res.status(404).json({ error: "This question isn't in your history." });
  res.json(updated);
});

app.delete("/api/history/:id", async (req, res) => {
  const removed = await deleteThread(req.clientId, req.params.id);
  if (!removed) return res.status(404).json({ error: "This question isn't in your history." });
  await deleteHistoryFiles(req.clientId, removed.fileIds);
  res.json({ ok: true });
});

// "Clear history": every question of this browser (never another browser's).
app.delete("/api/history", async (req, res) => {
  const { deleted, fileIds } = await clearHistory(req.clientId);
  await deleteHistoryFiles(req.clientId, fileIds);
  res.json({ ok: true, deleted });
});

// ---------- document management (the Documents page) ----------
// Errors meant for the person (DocumentError) carry their own status; anything else is a 500.
function documentRoute(handler) {
  return async (req, res) => {
    try {
      await handler(req, res);
    } catch (err) {
      if (err instanceof DocumentError) return res.status(err.status).json({ error: err.message });
      console.error(err);
      res.status(500).json({ error: "Something went wrong with the document library. Check the server log." });
    }
  };
}

app.get("/api/documents", documentRoute(async (req, res) => res.json(await listDocuments())));

app.post("/api/documents", (req, res) => {
  receiveDocument(req, res, (err) =>
    documentRoute(async () => {
      if (err?.code === "LIMIT_FILE_SIZE") throw new DocumentError(400, `Documents must be under ${DOC_LIMITS.maxBytes / 1024 / 1024} MB.`);
      if (err?.name === "MulterError") throw new DocumentError(400, err.message);
      if (err) throw err;
      if (!req.file) throw new DocumentError(400, "No file received.");
      res.status(202).json(await addDocument(req.file)); // 202: accepted, indexing carries on in the background
    })(req, res)
  );
});

// The PDF itself, so it can be read in the browser before removing, restoring or deleting it.
function sendDocument(removed) {
  return documentRoute((req, res) => {
    const doc = documentFile(req.params.file, { removed });
    res.set({
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(doc.file)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-cache",
    });
    res.sendFile(doc.path); // supports range requests, so big books start showing before they've fully loaded
  });
}
app.get("/api/documents/removed/:file/file", sendDocument(true));
app.get("/api/documents/:file/file", sendDocument(false));

app.delete("/api/documents/removed/:file", documentRoute(async (req, res) => res.json(await deleteRemovedDocument(req.params.file))));
app.delete("/api/documents/:file", documentRoute(async (req, res) => res.json(await removeDocument(req.params.file))));
app.post("/api/documents/:file/restore", documentRoute(async (req, res) => res.status(202).json(await restoreDocument(req.params.file))));
app.post("/api/documents/:file/reindex", documentRoute(async (req, res) => res.status(202).json(await reindexDocument(req.params.file))));

// Unknown /api routes get a JSON 404 (not the React page).
app.use("/api", (req, res) => res.status(404).json({ error: "Unknown API route." }));

// Anything an /api route didn't handle itself (e.g. the database is down): a JSON error the app can show.
app.use("/api", (err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  const dbDown = /ECONNREFUSED|DATABASE_URL|connect|terminat/i.test(`${err?.code ?? ""} ${err?.message ?? ""}`);
  res.status(dbDown ? 503 : 500).json({
    error: dbDown ? "The database isn't reachable right now. Please try again in a moment." : "Something went wrong. Please try again.",
  });
});

// Serve the built React app. Any other GET returns index.html so React Router can
// handle URLs like /library on a page refresh.
const hasBuild = fs.existsSync(path.join(WEB_DIST, "index.html"));
if (hasBuild) {
  app.use(express.static(WEB_DIST));
  app.get("/{*path}", (req, res) => res.sendFile(path.join(WEB_DIST, "index.html")));
}

// In the background after startup: load the embedding model (downloaded once, the first time) and embed
// the book excerpts and saved questions that have no vector yet. Only new or changed items are embedded,
// so after the first run this takes a second or two. Until it's done, search uses keywords only.
async function prepareVectors() {
  try {
    await warmUp();
    const books = await syncChunkVectors();
    const questions = await syncQuestionEmbeddings();
    const added = books.added + questions.added;
    console.log(
      `Vectors (${vectorModel}): ${books.total} excerpts, ${questions.total} saved questions` + (added ? ` (embedded ${added} now)` : "")
    );
  } catch (err) {
    console.warn(`⚠ Meaning search unavailable, using keyword search only: ${err.message}`);
  }
}

// After startup: connect to the database (creating or updating its tables), load the book excerpts into
// the keyword search, carry on indexing books left half done, then make the vectors.
async function startUp() {
  try {
    await migrate();
    console.log("Database: connected");
  } catch (err) {
    console.warn(`⚠ Database unavailable: ${err.message} Start it with \`npm run db:up\`.`);
    return;
  }
  try {
    const excerpts = await indexReady();
    console.log(`Book excerpts loaded: ${excerpts}`);
    if (excerpts === 0) {
      console.warn("⚠ The book library is empty: answers won't use JOD's books. Run `npm run import-json` (old data/chunks.json) or `npm run ingest`.");
    }
    const resumed = await resumeUnfinished();
    if (resumed.length) console.log(`Documents: carrying on indexing ${resumed.join(", ")}`);
  } catch (err) {
    console.warn(`⚠ Couldn't load the book library: ${err.message}`);
  }
  await prepareVectors();
}

// Start the server, but only when this file is the one being run (npm start, npm run dev): a test that
// imports `app` picks its own port and database.
const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
if (isMain) app.listen(PORT, (error) => {
  if (error) {
    console.error(
      error.code === "EADDRINUSE"
        ? `Port ${PORT} is already in use (is the app already running in another terminal?). Stop it, or set PORT in .env.`
        : error
    );
    process.exit(1);
  }
  console.log(`JOD API running at http://localhost:${PORT}/api`);
  console.log(
    hasBuild
      ? `App: http://localhost:${PORT}`
      : "No React build found. Use `npm run dev` (app on http://localhost:5173) or run `npm run build` first."
  );
  startUp();
  if (!hasKey) console.warn("⚠ No ANTHROPIC_API_KEY set: new answers will fail until you add it to .env");
  if (!configuredAccount()) console.warn("⚠ No AUTH_USERNAME / AUTH_PASSWORD set: nobody can log in until you add them to .env");
  if (!process.env.SESSION_SECRET) console.warn("⚠ No SESSION_SECRET set: everyone is logged out whenever the server restarts");
});
