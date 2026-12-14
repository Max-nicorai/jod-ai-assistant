// Bring the vector database (data/vectors/) up to date with the book excerpts (data/chunks.json) and
// the answer library (the database), without reading any PDFs again.
//
// Run with:  npm run embed            only what's missing or gone (normally nothing)
//            npm run embed -- --fresh throw the vectors away and embed everything again
//
// The server does the same thing in the background when it starts, so you rarely need this. Use it
// after changing EMBED_MODEL in .env (it notices the change and rebuilds anyway), or to see the counts.

import fs from "node:fs";
import { readChunks } from "../src/knowledge.js";
import { syncChunkVectors, stats } from "../src/vectorstore.js";
import { syncQuestionEmbeddings } from "../src/library.js";
import { closeDb } from "../src/db.js";

const DIR = process.env.VECTORS_DIR || "data/vectors";

if (process.argv.includes("--fresh")) {
  fs.rmSync(DIR, { recursive: true, force: true });
  console.log(`Removed ${DIR}/`);
}

const started = Date.now();
console.log("Embedding (the first run downloads the model)…");
const books = await syncChunkVectors(readChunks());
console.log(`Book excerpts: ${books.added} embedded, ${books.removed} removed`);
const questions = await syncQuestionEmbeddings();
console.log(`Saved questions: ${questions.added} embedded, ${questions.removed} removed`);

const s = await stats();
console.log(`\n${s.model}: ${s.chunks} excerpts, ${s.questions} questions in ${DIR}/ (${((Date.now() - started) / 1000).toFixed(1)} s)`);
await closeDb();
