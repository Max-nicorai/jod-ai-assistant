// Document management: add a book to the library, remove one, restore it, or index it again,
// while the app is running (the Documents page). Uses the same steps as `npm run ingest`
// (src/knowledge.js), but for one book at a time.
//
//   ADD      browser ──POST /api/documents (PDF)──► multer saves it to uploads/incoming/
//            ──► check it (really a PDF? not locked? not too big? not already in the library?)
//            ──► move it to sources/  ──► answer "queued" straight away (202)
//            ──► in the background, one book at a time: read every page (OCR for scanned pages)
//                ──► cut into chunks ──► save them in the database (table "chunks") ──► reload the keyword index
//                ──► embed the new chunks (vectorstore.js)
//   REMOVE   move the PDF (and its OCR text) to sources/removed/, drop its chunks (their vectors go with them)
//   RESTORE  move it back from sources/removed/ and index it again
//   RE-INDEX read it again (e.g. after a failure)
//
// A book's chunks are found by their `source`: the title made from the file name (titleFromFile).
// That's also why two books can't have the same title. What we know about each book (when it was added,
// its pages, …) is in the table "documents"; the PDF itself stays a file.
//
// Nothing is ever deleted by "Remove": the PDF waits in sources/removed/ until someone restores it
// or deletes it for good.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import multer from "multer";
import { query } from "./db.js";
import {
  OCR_DIR,
  REMOVED_DIR,
  SOURCES_DIR,
  chunkPages,
  extractPages,
  moveOcr,
  openPdf,
  replaceBookChunks,
  titleFromFile,
} from "./knowledge.js";
import { reloadIndex } from "./retrieve.js";
import { syncChunkVectors, whenWritten } from "./vectorstore.js";

const INCOMING_DIR = path.join("uploads", "incoming"); // uploads wait here until they've been checked
const REMOVED_OCR_DIR = path.join(REMOVED_DIR, "ocr");

export const DOC_LIMITS = {
  maxBytes: Number(process.env.MAX_DOC_MB || 100) * 1024 * 1024,
  maxPages: Number(process.env.MAX_DOC_PAGES || 1000),
};

/** An error the person should see, with the HTTP status to send. */
export class DocumentError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ---------- small helpers ----------

const pdfsIn = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith(".pdf")) : []);

// Only names that really are in the folder are accepted, so a request can never reach
// another path (e.g. "../.env").
function findFile(dir, name) {
  return pdfsIn(dir).find((f) => f === name) ?? null;
}

// ---------- what we know about each book (table "documents") ----------

// The fields the code uses → their columns. Only these names are ever put into the SQL.
const META_COLUMNS = {
  pages: "pages",
  textPages: "text_pages",
  addedAt: "added_at",
  indexedAt: "indexed_at",
  removedAt: "removed_at",
};

const iso = (value) => (value instanceof Date ? value.toISOString() : value);

const toMeta = (r) => ({
  pages: r.pages,
  textPages: r.text_pages,
  addedAt: iso(r.added_at),
  indexedAt: iso(r.indexed_at),
  removedAt: iso(r.removed_at),
});

/** Every book's details, as { fileName: { pages, textPages, addedAt, indexedAt, removedAt } }. */
async function readMeta() {
  const rows = await query("SELECT * FROM documents");
  return Object.fromEntries(rows.map((r) => [r.file, toMeta(r)]));
}

/** One book's details ({} if there are none). */
async function metaOf(file) {
  const [row] = await query("SELECT * FROM documents WHERE file = $1", [file]);
  return row ? toMeta(row) : {};
}

/** Change some of a book's details (the others stay as they are); `null` forgets the book. */
async function updateMeta(file, changes) {
  if (changes === null) return void (await query("DELETE FROM documents WHERE file = $1", [file]));
  const fields = Object.keys(changes);
  const columns = fields.map((f) => META_COLUMNS[f] ?? fail(`unknown document field "${f}"`));
  await query(
    `INSERT INTO documents (file, ${columns.join(", ")}) VALUES ($1, ${columns.map((_, i) => `$${i + 2}`).join(", ")})
     ON CONFLICT (file) DO UPDATE SET ${columns.map((c) => `${c} = EXCLUDED.${c}`).join(", ")}`,
    [file, ...fields.map((f) => changes[f])]
  );
}

function fail(message) {
  throw new Error(message);
}

/** How many excerpts a book (by title) has in the library. */
async function chunkCountOf(title) {
  const [{ n }] = await query("SELECT count(*) AS n FROM chunks WHERE source = $1", [title]);
  return Number(n);
}

// Browsers send file names as raw bytes that multer reads as latin1: turn them back into proper text,
// and keep only characters that are safe in a file name on every system.
export function safeFileName(raw) {
  const name = Buffer.from(raw || "", "latin1")
    .toString("utf8")
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, "")
    .replace(/^[\s.]+/, "") // no hidden files or names made only of dots
    .trim()
    .slice(0, 120);
  if (!name || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) return null; // Windows reserved names
  return name;
}

function moveFile(from, to) {
  try {
    fs.renameSync(from, to);
  } catch (err) {
    if (err.code !== "EXDEV") throw err; // different drives: copy, then delete
    fs.copyFileSync(from, to);
    fs.rmSync(from, { force: true });
  }
}

// Swap one book's chunks for new ones (none = remove it), save, and reload the keyword search.
// Changes run one after another, so e.g. "Remove" always lands after a reading of the same book that was
// already saving. `skipIf()` is checked when its turn comes (a book removed while it waited isn't saved).
// Resolves to null if skipped, otherwise { total, vectors }: the vectors follow in the background
// (`vectors` resolves when they're in); until then new chunks are found by keyword only.
let chunkChanges = Promise.resolve();
function replaceChunks(title, newChunks, { skipIf = () => false } = {}) {
  const run = chunkChanges.then(async () => {
    if (skipIf()) return null;
    await replaceBookChunks(title, newChunks);
    const total = await reloadIndex();
    const vectors = syncChunkVectors().catch((err) => {
      console.error(`Documents: couldn't update the vectors for "${title}" (keyword search still works):`, err.message);
    });
    return { total, vectors };
  });
  chunkChanges = run.catch(() => {});
  return run;
}

// ---------- the indexing queue (one book at a time: OCR uses a lot of CPU) ----------

const jobs = new Map(); // file -> { state: "queued" | "processing" | "failed", done, total, ocrPages, error }
let queue = Promise.resolve();

function enqueue(file, totalPages = 0) {
  const job = { state: "queued", done: 0, total: totalPages, ocrPages: 0, error: null, cancelled: false };
  jobs.set(file, job);
  queue = queue.then(() => indexDocument(file, job));
  return job;
}

/** Resolves when every queued book has been indexed (used by the tests). */
export const whenIdle = async () => {
  await queue;
  await chunkChanges;
  await whenWritten();
};

// A book removed while its scans were being read: the last pages were saved after "Remove" had moved the
// book's OCR text away. Put them where the PDF is now, so restoring it doesn't read those pages again.
function keepOcrWithPdf(file) {
  if (fs.existsSync(path.join(SOURCES_DIR, file))) return; // restored already
  if (fs.existsSync(path.join(REMOVED_DIR, file))) moveOcr(file, OCR_DIR, REMOVED_OCR_DIR);
  else fs.rmSync(path.join(OCR_DIR, file.replace(/\.pdf$/i, ".json")), { force: true }); // deleted for good
}

async function indexDocument(file, job) {
  if (job.cancelled) return;
  job.state = "processing";
  try {
    const pages = await extractPages(file, {
      ocrMissing: true, // scanned pages are read with OCR now
      onPage: (p) => Object.assign(job, p),
      shouldStop: () => job.cancelled, // removed while it was being read
    });
    if (!pages || job.cancelled) return keepOcrWithPdf(file);

    const title = titleFromFile(file);
    const chunks = chunkPages(title, pages);
    const saved = await replaceChunks(title, chunks, { skipIf: () => job.cancelled });
    if (!saved) return; // removed while it waited to be saved
    await saved.vectors; // the book shows "processing" until its vectors are in too
    await updateMeta(file, {
      pages: pages.length,
      textPages: pages.filter((p) => p.text.length > 50).length,
      indexedAt: new Date().toISOString(),
    });
    jobs.delete(file);
    console.log(`Documents: indexed "${title}": ${pages.length} pages, ${chunks.length} chunks`);
  } catch (err) {
    console.error(`Documents: couldn't index ${file}:`, err);
    job.state = "failed";
    job.error = "This PDF couldn't be read. Try again, or remove it.";
  }
}

// ---------- what the Documents page shows ----------

function statusOf(file, meta, chunks) {
  const job = jobs.get(file);
  if (job) return job.state;
  if (meta.indexedAt || chunks > 0) return "ready";
  return "not-indexed";
}

// Books added with `npm run ingest` have no page count saved yet: count them once.
async function pageCount(file, dir) {
  try {
    const pdf = await openPdf(fs.readFileSync(path.join(dir, file)));
    const n = pdf.numPages;
    await pdf.loadingTask.destroy();
    return n;
  } catch {
    return null;
  }
}

export async function listDocuments() {
  const chunksPerSource = new Map();
  let classUpdateChunks = 0;
  let totalChunks = 0;
  for (const r of await query("SELECT source, kind, count(*) AS n FROM chunks GROUP BY source, kind")) {
    const n = Number(r.n);
    totalChunks += n;
    if (r.kind === "class-update") classUpdateChunks += n;
    else chunksPerSource.set(r.source, (chunksPerSource.get(r.source) || 0) + n);
  }

  const meta = await readMeta();
  for (const [dir, file] of [...pdfsIn(SOURCES_DIR).map((f) => [SOURCES_DIR, f]), ...pdfsIn(REMOVED_DIR).map((f) => [REMOVED_DIR, f])]) {
    if (meta[file]?.pages == null) {
      const pages = await pageCount(file, dir);
      if (pages) await updateMeta(file, { pages });
    }
  }
  const saved = await readMeta();

  const documents = pdfsIn(SOURCES_DIR)
    .map((file) => {
      const m = saved[file] || {};
      const title = titleFromFile(file);
      const chunks = chunksPerSource.get(title) || 0;
      const job = jobs.get(file);
      return {
        file,
        title,
        size: fs.statSync(path.join(SOURCES_DIR, file)).size,
        pages: m.pages ?? null,
        textPages: m.textPages ?? null,
        chunks,
        addedAt: m.addedAt ?? null, // null: was there before the Documents page existed
        indexedAt: m.indexedAt ?? null,
        status: statusOf(file, m, chunks),
        progress: job ? { done: job.done, total: job.total, ocrPages: job.ocrPages } : null,
        error: job?.error ?? null,
      };
    })
    .sort((a, b) => a.title.localeCompare(b.title));

  const removed = pdfsIn(REMOVED_DIR)
    .map((file) => ({
      file,
      title: titleFromFile(file),
      size: fs.statSync(path.join(REMOVED_DIR, file)).size,
      pages: saved[file]?.pages ?? null,
      removedAt: saved[file]?.removedAt ?? null,
    }))
    .sort((a, b) => (b.removedAt || "").localeCompare(a.removedAt || ""));

  return {
    documents,
    removed,
    classUpdates: { chunks: classUpdateChunks },
    totalChunks,
    limits: { maxMb: DOC_LIMITS.maxBytes / 1024 / 1024, maxPages: DOC_LIMITS.maxPages },
  };
}

// ---------- add ----------

/** Express middleware: receives ONE PDF in the form field "file" into uploads/incoming/. */
export const receiveDocument = multer({
  storage: multer.diskStorage({
    destination: (req, file, done) => {
      fs.mkdirSync(INCOMING_DIR, { recursive: true });
      done(null, INCOMING_DIR);
    },
    filename: (req, file, done) => done(null, `${crypto.randomUUID()}.pdf`), // never the person's file name
  }),
  limits: { fileSize: DOC_LIMITS.maxBytes, files: 1 },
  fileFilter: (req, file, done) => {
    if (path.extname(file.originalname).toLowerCase() !== ".pdf") {
      return done(new DocumentError(400, "Only PDF files can be added to the library."));
    }
    done(null, true);
  },
}).single("file");

/**
 * Check an uploaded PDF and add it to the library. `upload` is multer's file: { path, originalname, size }.
 * Returns straight away with status "queued": the reading and indexing happen in the background.
 */
export async function addDocument(upload) {
  try {
    const name = safeFileName(upload.originalname);
    if (!name || !name.toLowerCase().endsWith(".pdf")) {
      throw new DocumentError(400, "Only PDF files can be added to the library.");
    }
    if (upload.size > DOC_LIMITS.maxBytes) {
      throw new DocumentError(400, `Documents must be under ${DOC_LIMITS.maxBytes / 1024 / 1024} MB.`);
    }

    // Already there? Same file name, or a different file name that gives the same title.
    const lower = name.toLowerCase();
    const title = titleFromFile(name);
    if (pdfsIn(SOURCES_DIR).some((f) => f.toLowerCase() === lower || titleFromFile(f) === title)) {
      throw new DocumentError(409, `"${title}" is already in the library. Remove it first to replace it.`);
    }
    if (pdfsIn(REMOVED_DIR).some((f) => f.toLowerCase() === lower || titleFromFile(f) === title)) {
      throw new DocumentError(409, `"${title}" was removed earlier. Restore it from "Removed documents", or delete that copy first.`);
    }
    if ((await chunkCountOf(title)) > 0) {
      throw new DocumentError(409, `The library already has excerpts called "${title}". Rename the file and try again.`);
    }

    // Really a PDF? (the first bytes of every PDF are "%PDF-"; the file name alone proves nothing)
    const bytes = fs.readFileSync(upload.path);
    if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") {
      throw new DocumentError(400, "This file isn't a real PDF.");
    }
    let pages;
    try {
      const pdf = await openPdf(bytes);
      pages = pdf.numPages;
      await pdf.loadingTask.destroy();
    } catch (err) {
      if (err?.name === "PasswordException") throw new DocumentError(400, "This PDF is password-protected. Remove the password and try again.");
      throw new DocumentError(400, "This PDF couldn't be opened. It may be damaged.");
    }
    if (pages > DOC_LIMITS.maxPages) {
      throw new DocumentError(400, `This PDF has ${pages} pages. The limit is ${DOC_LIMITS.maxPages}.`);
    }

    fs.mkdirSync(SOURCES_DIR, { recursive: true });
    moveFile(upload.path, path.join(SOURCES_DIR, name));
    await updateMeta(name, { addedAt: new Date().toISOString(), pages, indexedAt: null, removedAt: null });
    enqueue(name, pages);
    return { file: name, title, pages, status: "queued" };
  } finally {
    fs.rmSync(upload.path, { force: true }); // gone already if it was moved; deleted if it was refused
  }
}

// ---------- read ----------

/**
 * Where a book's PDF is on disk, so it can be opened and read in the browser (the "Read" button).
 * `removed`: look in the removed books instead. Only real file names in that folder are found.
 */
export function documentFile(name, { removed = false } = {}) {
  const dir = removed ? REMOVED_DIR : SOURCES_DIR;
  const file = findFile(dir, name);
  if (!file) throw new DocumentError(404, removed ? "This document isn't in the removed list." : "This document isn't in the library.");
  return { file, path: path.resolve(dir, file) };
}

// ---------- remove, restore, delete for good, re-index ----------

export async function removeDocument(name) {
  const file = findFile(SOURCES_DIR, name);
  if (!file) throw new DocumentError(404, "This document isn't in the library.");

  const job = jobs.get(file);
  if (job) job.cancelled = true; // stop indexing it
  jobs.delete(file);

  fs.mkdirSync(REMOVED_DIR, { recursive: true });
  fs.rmSync(path.join(REMOVED_DIR, file), { force: true }); // an older removed copy with the same name
  moveFile(path.join(SOURCES_DIR, file), path.join(REMOVED_DIR, file));
  moveOcr(file, OCR_DIR, REMOVED_OCR_DIR);

  const title = titleFromFile(file);
  const before = await chunkCountOf(title);
  const { total: totalChunks } = await replaceChunks(title, []);
  await updateMeta(file, { removedAt: new Date().toISOString() });
  return { file, title, removedChunks: before, totalChunks };
}

export async function restoreDocument(name) {
  const file = findFile(REMOVED_DIR, name);
  if (!file) throw new DocumentError(404, "This document isn't in the removed list.");
  const title = titleFromFile(file);
  if (pdfsIn(SOURCES_DIR).some((f) => f.toLowerCase() === file.toLowerCase() || titleFromFile(f) === title)) {
    throw new DocumentError(409, `A document called "${title}" is already in the library.`);
  }

  moveFile(path.join(REMOVED_DIR, file), path.join(SOURCES_DIR, file));
  moveOcr(file, REMOVED_OCR_DIR, OCR_DIR); // saved OCR text comes back too: no need to read scans again
  await updateMeta(file, { removedAt: null, indexedAt: null });
  enqueue(file, (await metaOf(file)).pages ?? 0);
  return { file, title, status: "queued" };
}

/** Delete a removed document for good (the PDF and its OCR text). Can't be undone. */
export async function deleteRemovedDocument(name) {
  const file = findFile(REMOVED_DIR, name);
  if (!file) throw new DocumentError(404, "This document isn't in the removed list.");
  fs.rmSync(path.join(REMOVED_DIR, file), { force: true });
  fs.rmSync(path.join(REMOVED_OCR_DIR, file.replace(/\.pdf$/i, ".json")), { force: true });
  await updateMeta(file, null);
  return { file };
}

export async function reindexDocument(name) {
  const file = findFile(SOURCES_DIR, name);
  if (!file) throw new DocumentError(404, "This document isn't in the library.");
  const job = jobs.get(file);
  if (job && job.state !== "failed") throw new DocumentError(409, "This document is already being indexed.");
  enqueue(file, (await metaOf(file)).pages ?? 0);
  return { file, title: titleFromFile(file), status: "queued" };
}

/**
 * When the server starts: delete half-finished uploads, and carry on indexing books that were
 * added but not finished when the server last stopped.
 */
export async function resumeUnfinished() {
  fs.rmSync(INCOMING_DIR, { recursive: true, force: true });
  const meta = await readMeta();
  const indexed = new Set((await query("SELECT DISTINCT source FROM chunks")).map((r) => r.source));
  const unfinished = pdfsIn(SOURCES_DIR).filter((f) => meta[f] && !meta[f].indexedAt && !indexed.has(titleFromFile(f)));
  for (const file of unfinished) enqueue(file, meta[file]?.pages ?? 0);
  return unfinished;
}
