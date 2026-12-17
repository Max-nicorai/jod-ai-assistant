// The book library ("knowledge base") the search runs over: reading PDFs, cutting them into
// chunks, and saving the chunks. Used by `npm run ingest` (rebuild everything) and by the
// Documents page (add, remove or re-index one book while the app runs, see documents.js).
//
//   PDF ──► text of every page ──► (scanned page? read the image with OCR) ──► ~1,200-character chunks
//                                                                                   │
//                                         database table "chunks"  ◄────────────────┘  (what retrieve.js searches)
//                                                   │
//                       vectorstore.js: one embedding per chunk, in the same row (pgvector)
//
// The PDFs and their OCR text stay files (SOURCES_DIR; the tests use a temporary folder).

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { query, transaction } from "./db.js";

export const SOURCES_DIR = process.env.SOURCES_DIR || "sources"; // JOD's PDFs (server/sources/)
export const OCR_DIR = path.join(SOURCES_DIR, "ocr"); // text read from scanned pages, one .json per PDF
export const REMOVED_DIR = path.join(SOURCES_DIR, "removed"); // books taken out of the library (can be restored)
export const CLASS_UPDATES_FILE = "data/class-updates.json"; // input for `npm run ingest`, made by `npm run class-updates`

const CHUNK_SIZE = 1200; // characters per chunk
const OVERLAP = 200; // repeat a little text between chunks so ideas aren't cut in half
const MIN_PAGE_TEXT = 50; // a page with less text than this is treated as a scanned image
const OCR_SCALE = 2.5; // render pages larger than normal: sharper image = better OCR
const OCR_SAVE_EVERY = 10; // save the text of scanned pages this often: a restart loses at most this many pages
// OCR on a picture (a cover, an illustration) "reads" gibberish with low confidence. Measured on JOD's books:
// real text scores 60–95%, pictures 25–46%. Below this, the page is left out of the search.
export const MIN_OCR_CONFIDENCE = 50;
// Some scans use JBIG2 compression, which pdfjs decodes with a helper file in its wasm/ folder.
const PDFJS_DIR = path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
const WASM_URL = path.join(PDFJS_DIR, "wasm").replaceAll("\\", "/") + "/";

// Clean up a PDF file name into a readable title, e.g.
// "O Neill Cecily-Lambert Alan_Drama Structures.pdf" -> "O Neill Cecily-Lambert Alan — Drama Structures"
// The title is what answers cite, and how the chunks of one book are found again (chunk.source).
export function titleFromFile(file) {
  return path
    .basename(file, path.extname(file))
    .replace(/\s*\(\d+\)$/, "")
    .replace(/_/g, " — ");
}

// Split one page of text into overlapping chunks.
export function splitIntoChunks(text) {
  const chunks = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + CHUNK_SIZE, text.length);
    // Try to end on a sentence boundary so chunks read naturally.
    if (end < text.length) {
      const lastStop = text.lastIndexOf(". ", end);
      if (lastStop > start + CHUNK_SIZE / 2) end = lastStop + 1;
    }
    chunks.push(text.slice(start, end).trim());
    if (end >= text.length) break;
    start = end - OVERLAP;
  }
  return chunks.filter((c) => c.length > 80); // drop tiny fragments (headers, page numbers)
}

// ---------- reading PDFs ----------

/** Open a PDF from bytes (throws for files that aren't valid PDFs or are password-protected). */
export function openPdf(bytes) {
  return getDocument({ data: new Uint8Array(bytes), verbosity: 0, wasmUrl: WASM_URL }).promise;
}

const ocrFileFor = (file, dir = OCR_DIR) => path.join(dir, file.replace(/\.pdf$/i, ".json"));

// What OCR has already read for this PDF, as { pageNumber: { text, confidence } }.
export function loadOcr(file) {
  const ocrFile = ocrFileFor(file);
  if (!fs.existsSync(ocrFile)) return {};
  const { pages } = JSON.parse(fs.readFileSync(ocrFile, "utf8"));
  return Object.fromEntries(pages.map((p) => [p.page, p]));
}

// OCR text is used only if OCR was confident it read real text (old files without a score are trusted).
const usableOcr = (read) => (read && (read.confidence ?? 100) >= MIN_OCR_CONFIDENCE ? read.text : "");

// Save what OCR read, next to what was saved before. Written to a second file first and then swapped in: a
// server stopped in the middle of writing leaves the old file whole, not half a file that can't be read.
function saveOcr(file, ocrPages) {
  const ocrFile = ocrFileFor(file);
  const old = fs.existsSync(ocrFile) ? JSON.parse(fs.readFileSync(ocrFile, "utf8")).pages : [];
  const byPage = new Map([...old, ...ocrPages].map((p) => [p.page, p]));
  const pages = [...byPage.values()].sort((a, b) => a.page - b.page);
  fs.mkdirSync(OCR_DIR, { recursive: true });
  fs.writeFileSync(`${ocrFile}.tmp`, JSON.stringify({ file, pages }, null, 1));
  fs.renameSync(`${ocrFile}.tmp`, ocrFile);
}

// OCR tools are only loaded the first time a scanned page needs them (they're heavy).
async function startOcr() {
  const [{ createCanvas }, { createWorker }] = await Promise.all([import("@napi-rs/canvas"), import("tesseract.js")]);
  const worker = await createWorker("eng");
  return {
    async read(pdf, pageNumber) {
      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale: OCR_SCALE });
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff"; // white background so the text stands out
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      const { data } = await worker.recognize(canvas.toBuffer("image/png"));
      const text = data.text.replace(/-\n(?=[a-z])/g, "").replace(/\s+/g, " ").trim(); // join hyphenated line breaks
      return { page: pageNumber, text, confidence: Math.round(data.confidence) };
    },
    stop: () => worker.terminate(),
  };
}

/** How scanned pages are read: start() → { read(pdf, pageNumber), stop() }. The tests put a fake one here. */
export const ocrReader = { start: startOcr };

/**
 * The text of every page of a PDF in SOURCES_DIR, as [{ page, text }].
 * A page with almost no text is a scanned image: its OCR text is used instead. With `ocrMissing`,
 * pages that were never OCR'd are read now (a few seconds each) and saved to sources/ocr/ for next time,
 * every OCR_SAVE_EVERY pages: if the server stops half way, reading carries on from there.
 * `onPage({ done, total, ocrPages })` reports progress. If `shouldStop()` returns true, it stops and returns null.
 */
export async function extractPages(file, { ocrMissing = false, onPage = () => {}, shouldStop = () => false } = {}) {
  const pdf = await openPdf(fs.readFileSync(path.join(SOURCES_DIR, file)));
  const ocr = loadOcr(file);
  const pages = [];
  let ocrPages = 0; // scanned pages read now
  let unsaved = 0;
  const save = () => {
    saveOcr(file, Object.values(ocr)); // all we know, also from before: "Remove" may have moved the saved file away
    unsaved = 0;
  };
  let reader = null;
  try {
    for (let i = 1; i <= pdf.numPages; i++) {
      if (shouldStop()) return null;
      const content = await (await pdf.getPage(i)).getTextContent();
      let text = content.items
        .map((item) => item.str)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      if (text.length < MIN_PAGE_TEXT) {
        // Scanned page: use the OCR text instead. Read it now if it was never read (each page only once,
        // even if OCR found nothing on it).
        let read = ocr[i];
        if (!read && ocrMissing) {
          reader ??= await ocrReader.start();
          read = ocr[i] = await reader.read(pdf, i);
          ocrPages++;
          if (++unsaved >= OCR_SAVE_EVERY) {
            try {
              save();
            } catch (err) {
              console.warn(`OCR: couldn't save ${file} yet (${err.message}); trying again after the next page`);
            }
          }
        }
        text = usableOcr(read) || text;
      }
      pages.push({ page: i, text });
      onPage({ done: i, total: pdf.numPages, ocrPages });
    }
  } finally {
    if (reader) await reader.stop();
    if (unsaved) save(); // keep OCR work even if stopped half way
    await pdf.loadingTask.destroy(); // free the PDF's memory
  }
  return pages;
}

/** Cut one book into chunks: [{ source, page, text }] (ids are given when the chunks are saved). */
export function chunkPages(source, pages) {
  return pages.flatMap(({ page, text }) => splitIntoChunks(text).map((chunkText) => ({ source, page, text: chunkText })));
}

// ---------- the chunks table (what the search reads) ----------

/**
 * A chunk's stable name: the same book, page and text always give the same key, even when the chunk's
 * position changes because another book was added or removed. It's the table's primary key, so saving a
 * book again keeps the vectors of the chunks that didn't change: a chunk is only ever embedded once.
 */
export const chunkKey = (c) => crypto.createHash("sha1").update(`${c.source}|${c.page ?? ""}|${c.text}`).digest("hex");

const INSERT_BATCH = 500; // chunks per INSERT statement

const toChunk = (r) => ({
  id: r.position,
  key: r.key,
  source: r.source,
  page: r.page,
  kind: r.kind,
  level: r.level,
  text: r.text,
});

/** Every chunk in the library, in order: [{ id, key, source, page, kind, level, text }]. */
export async function readChunks() {
  const rows = await query("SELECT key, position, source, page, kind, level, text FROM chunks ORDER BY position, key");
  return rows.map(toChunk);
}

// Give each chunk its key, and drop exact repeats (same book, page and text: they'd only count twice in the search).
function withKeys(chunks) {
  const byKey = new Map();
  for (const c of chunks) {
    const key = c.key ?? chunkKey(c);
    if (!byKey.has(key)) byKey.set(key, { ...c, key });
  }
  return [...byKey.values()];
}

// Insert chunks numbered from `first`. A chunk that's already there (same key) only gets its new position,
// so it keeps its vector.
async function insertChunks(tx, chunks, first) {
  for (let i = 0; i < chunks.length; i += INSERT_BATCH) {
    const rows = chunks.slice(i, i + INSERT_BATCH).map((c, j) => ({
      key: c.key,
      position: first + i + j,
      source: c.source,
      page: c.page ?? null,
      kind: c.kind ?? "book",
      level: c.level ?? null,
      text: c.text,
    }));
    await tx.query(
      `INSERT INTO chunks (key, position, source, page, kind, level, text)
       SELECT key, position, source, page, kind, level, text
       FROM jsonb_to_recordset($1::jsonb) AS x(key text, position int, source text, page int, kind text, level text, text text)
       ON CONFLICT (key) DO UPDATE SET position = EXCLUDED.position, kind = EXCLUDED.kind, level = EXCLUDED.level`,
      [JSON.stringify(rows)]
    );
  }
}

/**
 * Make the library exactly these chunks (`npm run ingest`), numbered 0, 1, 2… All in one transaction:
 * a failure half way leaves the old library as it was. Returns how many chunks it has now.
 */
export async function replaceAllChunks(chunks) {
  const list = withKeys(chunks);
  await transaction(async (tx) => {
    await tx.query("DELETE FROM chunks WHERE NOT (key = ANY($1::text[]))", [list.map((c) => c.key)]);
    await insertChunks(tx, list, 0);
  });
  return list.length;
}

/**
 * Swap one book's chunks (found by `source`, its title) for new ones; none = take the book out.
 * The book goes to the end of the library. One transaction, like replaceAllChunks.
 */
export async function replaceBookChunks(source, chunks) {
  const list = withKeys(chunks.map((c) => ({ ...c, source })));
  await transaction(async (tx) => {
    await tx.query("DELETE FROM chunks WHERE source = $1 AND NOT (key = ANY($2::text[]))", [source, list.map((c) => c.key)]);
    const [{ next }] = await tx.query("SELECT COALESCE(MAX(position), -1) + 1 AS next FROM chunks");
    await insertChunks(tx, list, Number(next));
  });
  return list.length;
}

// Move a book's OCR text along with it (into removed/ or back), so restoring needs no new OCR.
export function moveOcr(file, fromDir, toDir) {
  const from = ocrFileFor(file, fromDir);
  if (!fs.existsSync(from)) return;
  fs.mkdirSync(toDir, { recursive: true });
  fs.renameSync(from, ocrFileFor(file, toDir));
}
