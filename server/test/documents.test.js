// Tests for document management (add, remove, restore, re-index) and the chunking it uses.
// Everything runs in a temporary folder with a small PDF made on the fly: the real library
// (sources/, data/chunks.json) is never touched. No API key needed.
// Run with:  npm test

import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makePdf } from "./helpers/make-pdf.js";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "jod-docs-"));
const SOURCES = path.join(TMP, "sources");
fs.mkdirSync(SOURCES);
process.env.SOURCES_DIR = SOURCES;
process.env.CHUNKS_FILE = path.join(TMP, "chunks.json");
process.env.DOCUMENTS_FILE = path.join(TMP, "documents.json");
process.env.VECTORS_DIR = path.join(TMP, "vectors");
process.env.EMBED_PROVIDER = "fake"; // offline word-count vectors instead of the real model

// The library starts with one book that was added earlier (by `npm run ingest`).
const EXISTING = { id: 0, source: "Existing Book", page: 1, text: "Tableau and still image work for a class of thirty. ".repeat(4) };
fs.writeFileSync(process.env.CHUNKS_FILE, JSON.stringify([EXISTING]));

const knowledge = await import("../src/knowledge.js");
const docs = await import("../src/documents.js");
const { retrieve, getChunks } = await import("../src/retrieve.js");
const vectors = await import("../src/vectorstore.js");

after(async () => {
  await docs.whenIdle(); // let background vector updates finish before deleting their folder
  fs.rmSync(TMP, { recursive: true, force: true });
});

const PAGE_1 =
  "Zorbling is a mask exercise for young drama students. The teacher holds up a neutral mask and the class mirrors " +
  "the shape of the face, then freezes. Each child then walks the space as the mask would walk, slowly, with weight.";
const PAGE_2 =
  "Second page about zorbling: in pairs, one partner sculpts the other into a statue, then the class guesses the feeling. " +
  "Finish with a circle reflection about what the masks made the students notice about their own bodies.";

// What multer hands over: a file on disk with the name the browser sent.
function upload(name, bytes) {
  const tmpPath = path.join(TMP, `upload-${Math.random().toString(36).slice(2)}.pdf`);
  fs.writeFileSync(tmpPath, bytes);
  return { path: tmpPath, originalname: name, size: bytes.length };
}

const sourcesOf = (hits) => hits.map((h) => h.source);

test("titleFromFile makes a readable title from a file name", () => {
  assert.equal(knowledge.titleFromFile("O Neill Cecily_Drama Structures.pdf"), "O Neill Cecily — Drama Structures");
  assert.equal(knowledge.titleFromFile("Towsen_fools (1).pdf"), "Towsen — fools");
});

test("splitIntoChunks cuts long text into overlapping pieces and drops tiny ones", () => {
  const sentence = "Drama helps children explore feelings safely. ";
  const chunks = knowledge.splitIntoChunks(sentence.repeat(80)); // about 3,700 characters
  assert.ok(chunks.length >= 3);
  assert.ok(chunks.every((c) => c.length <= 1200));
  assert.ok(chunks.every((c) => c.endsWith(".")), "ends on a full stop when it can");
  assert.deepEqual(knowledge.splitIntoChunks("Page 12"), []); // a page number alone is dropped
});

test("scanned pages use their saved OCR text, but not gibberish read from pictures", async () => {
  // Pages 1 and 2 have no text layer (like a scan); OCR read page 1 well and page 2 was a picture.
  fs.writeFileSync(path.join(SOURCES, "Scan.pdf"), makePdf(["", ""]));
  fs.mkdirSync(path.join(SOURCES, "ocr"), { recursive: true });
  const ocr = {
    file: "Scan.pdf",
    pages: [
      { page: 1, text: "Hot seating: a student sits in role and the class asks questions about the story.", confidence: 91 },
      { page: 2, text: "litt | 1 10 1 I LL Hy fre Sd | | i i LL i fir Ti ql", confidence: 25 },
    ],
  };
  fs.writeFileSync(path.join(SOURCES, "ocr", "Scan.json"), JSON.stringify(ocr));

  const pages = await knowledge.extractPages("Scan.pdf"); // no new OCR: both pages were read before
  assert.equal(pages[0].text, ocr.pages[0].text);
  assert.equal(pages[1].text, "", "low-confidence OCR is left out");

  fs.rmSync(path.join(SOURCES, "Scan.pdf"));
  fs.rmSync(path.join(SOURCES, "ocr"), { recursive: true });
});

test("safeFileName keeps normal names and refuses dangerous ones", () => {
  assert.equal(docs.safeFileName("Mask Work.pdf"), "Mask Work.pdf");
  assert.equal(docs.safeFileName("../../.env"), "env"); // slashes and leading dots removed
  assert.equal(docs.safeFileName("CON.pdf"), null);
  assert.equal(docs.safeFileName(""), null);
});

test("adding a PDF indexes it in the background and makes it searchable", async () => {
  assert.equal((await retrieve("zorbling mask")).length, 0, "not in the library yet");

  const added = await docs.addDocument(upload("Mask Work_Zorbling.pdf", makePdf([PAGE_1, PAGE_2])));
  assert.deepEqual(added, { file: "Mask Work_Zorbling.pdf", title: "Mask Work — Zorbling", pages: 2, status: "queued" });
  assert.ok(fs.existsSync(path.join(SOURCES, "Mask Work_Zorbling.pdf")));

  await docs.whenIdle();
  const hits = await retrieve("zorbling mask");
  assert.ok(hits.length >= 2);
  assert.ok(sourcesOf(hits).every((s) => s === "Mask Work — Zorbling"));
  assert.deepEqual([...new Set(hits.map((h) => h.page))].sort(), [1, 2], "each excerpt knows its page");

  const { documents, totalChunks } = await docs.listDocuments();
  const doc = documents.find((d) => d.file === "Mask Work_Zorbling.pdf");
  assert.equal(doc.status, "ready");
  assert.equal(doc.pages, 2);
  assert.equal(doc.chunks, 2);
  assert.equal(totalChunks, 3);
  assert.equal((await vectors.stats()).chunks, 3, "every excerpt is in the vector database");

  // Saved to disk with ids 0, 1, 2 — and the book that was there before is untouched.
  const saved = JSON.parse(fs.readFileSync(process.env.CHUNKS_FILE, "utf8"));
  assert.deepEqual(saved.map((c) => c.id), [0, 1, 2]);
  assert.equal(saved[0].text, EXISTING.text);
});

test("the same book can't be added twice", async () => {
  const again = upload("Mask Work_Zorbling.pdf", makePdf([PAGE_1]));
  await assert.rejects(docs.addDocument(again), (err) => err.status === 409);
  const sameTitle = upload("Mask Work_Zorbling (1).pdf", makePdf([PAGE_1])); // a different file name, same title
  await assert.rejects(docs.addDocument(sameTitle), (err) => err.status === 409);
  assert.ok(!fs.existsSync(again.path) && !fs.existsSync(sameTitle.path), "refused uploads are deleted");
});

test("files that aren't real PDFs are refused", async () => {
  const fake = upload("notes.pdf", Buffer.from("just some text pretending to be a PDF"));
  await assert.rejects(docs.addDocument(fake), (err) => err.status === 400 && /isn't a real PDF/.test(err.message));
  const word = upload("lesson.docx", makePdf([PAGE_1]));
  await assert.rejects(docs.addDocument(word), (err) => err.status === 400);
  assert.equal(fs.readdirSync(SOURCES).filter((f) => f.endsWith(".pdf")).length, 1);
});

test("removing a book takes it out of the search but keeps the file", async () => {
  const result = docs.removeDocument("Mask Work_Zorbling.pdf");
  assert.equal(result.removedChunks, 2);
  assert.equal(result.totalChunks, 1);

  assert.equal((await retrieve("zorbling mask")).length, 0, "no longer found");
  assert.equal(getChunks().length, 1);
  await docs.whenIdle();
  const left = await vectors.stats();
  assert.equal(left.chunks, 1, "its vectors are gone too");
  assert.ok(!fs.existsSync(path.join(SOURCES, "Mask Work_Zorbling.pdf")));
  assert.ok(fs.existsSync(path.join(SOURCES, "removed", "Mask Work_Zorbling.pdf")), "kept in sources/removed/");

  const { documents, removed } = await docs.listDocuments();
  assert.equal(documents.length, 0);
  assert.equal(removed[0].file, "Mask Work_Zorbling.pdf");
  assert.ok(removed[0].removedAt);

  // Adding it again is refused with a hint to restore it instead.
  await assert.rejects(
    docs.addDocument(upload("Mask Work_Zorbling.pdf", makePdf([PAGE_1]))),
    (err) => err.status === 409 && /Restore/.test(err.message)
  );
});

test("restoring a removed book makes it searchable again", async () => {
  const result = docs.restoreDocument("Mask Work_Zorbling.pdf");
  assert.equal(result.status, "queued");
  await docs.whenIdle();
  assert.ok(sourcesOf(await retrieve("zorbling mask")).includes("Mask Work — Zorbling"));
  assert.equal(getChunks().length, 3);
});

test("re-indexing reads a book again without duplicating its excerpts", async () => {
  docs.reindexDocument("Mask Work_Zorbling.pdf");
  await docs.whenIdle();
  assert.equal(getChunks().filter((c) => c.source === "Mask Work — Zorbling").length, 2);
});

test("a book's PDF can be found to read it, in the library or among the removed ones", () => {
  const doc = docs.documentFile("Mask Work_Zorbling.pdf");
  assert.equal(doc.path, path.resolve(SOURCES, "Mask Work_Zorbling.pdf"));
  assert.ok(fs.readFileSync(doc.path, "latin1").startsWith("%PDF"));
  assert.throws(() => docs.documentFile("Mask Work_Zorbling.pdf", { removed: true }), (err) => err.status === 404);
});

test("names outside the library folder are never reached", () => {
  for (const name of ["../chunks.json", "..\\documents.json", "removed/Mask Work_Zorbling.pdf", "missing.pdf"]) {
    assert.throws(() => docs.removeDocument(name), (err) => err.status === 404, name);
    assert.throws(() => docs.reindexDocument(name), (err) => err.status === 404, name);
    assert.throws(() => docs.documentFile(name), (err) => err.status === 404, name);
    assert.throws(() => docs.documentFile(name, { removed: true }), (err) => err.status === 404, name);
  }
  assert.ok(fs.existsSync(process.env.CHUNKS_FILE));
});

test("a removed book can be deleted for good", async () => {
  docs.removeDocument("Mask Work_Zorbling.pdf");
  assert.ok(docs.documentFile("Mask Work_Zorbling.pdf", { removed: true }).path.includes("removed"), "still readable");
  docs.deleteRemovedDocument("Mask Work_Zorbling.pdf");
  assert.ok(!fs.existsSync(path.join(SOURCES, "removed", "Mask Work_Zorbling.pdf")));
  const { documents, removed } = await docs.listDocuments();
  assert.equal(documents.length + removed.length, 0);
  assert.throws(() => docs.restoreDocument("Mask Work_Zorbling.pdf"), (err) => err.status === 404);
});
