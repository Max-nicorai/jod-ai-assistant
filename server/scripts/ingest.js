// STEP 1 of the pipeline: turn ALL the PDFs in /sources into searchable text chunks, from scratch.
//
// Run with:  npm run ingest
// Output:    the database table "chunks" (one row per excerpt: key, source, page, text), replacing the old ones
//            and an embedding per new chunk and per saved question (pgvector, see src/vectorstore.js)
//
// (To add or remove ONE book while the app runs, use the Documents page instead: it uses the
//  same code, in src/knowledge.js and src/documents.js.)
//
// How it works:
//   1. Open each PDF and pull out the text of every page (OCR text for scanned pages, from `npm run ocr`).
//   2. Split long pages into ~1,200-character pieces ("chunks") so that later
//      we can send the AI only the few pieces that matter, not whole books.
//      Small, relevant context = cheaper and more accurate answers.
//   3. Add JOD's class updates (data/class-updates.json, made by `npm run class-updates`)
//      as extra chunks, tagged with their JOD level. Turn them off with
//      INCLUDE_CLASS_UPDATES=false in .env.
//   4. Save them all in one go (chunks that are gone are deleted, with their vectors), then embed every
//      chunk that has no vector yet and every saved question in the answer library. Unchanged chunks
//      keep their vectors: they're never embedded twice.
// Books taken out on the Documents page are in sources/removed/ and are skipped.

import fs from "node:fs";
import {
  CLASS_UPDATES_FILE,
  SOURCES_DIR,
  chunkPages,
  extractPages,
  replaceAllChunks,
  splitIntoChunks,
  titleFromFile,
} from "../src/knowledge.js";
import { syncChunkVectors } from "../src/vectorstore.js";
import { syncQuestionEmbeddings } from "../src/library.js";
import { closeDb } from "../src/db.js";

const INCLUDE_CLASS_UPDATES = process.env.INCLUDE_CLASS_UPDATES !== "false";

async function main() {
  const files = fs.readdirSync(SOURCES_DIR).filter((f) => f.toLowerCase().endsWith(".pdf"));
  if (files.length === 0) {
    console.error(`No PDFs found in ./${SOURCES_DIR}. Put JOD's documents there first.`);
    process.exit(1);
  }

  const allChunks = [];
  for (const file of files) {
    const source = titleFromFile(file);
    const pages = await extractPages(file);
    const pagesWithText = pages.filter((p) => p.text.length > 50).length;
    const chunks = chunkPages(source, pages);
    allChunks.push(...chunks);
    const warn = pagesWithText === 0 ? "  ⚠ no text found: scanned images, run `npm run ocr` first" : "";
    console.log(`${source}: ${pages.length} pages, ${pagesWithText} with text, ${chunks.length} chunks${warn}`);
  }

  // JOD class updates: real notes from JOD teachers about what each class did (names already removed).
  if (INCLUDE_CLASS_UPDATES && fs.existsSync(CLASS_UPDATES_FILE)) {
    const updates = JSON.parse(fs.readFileSync(CLASS_UPDATES_FILE, "utf8"));
    let count = 0;
    for (const u of updates) {
      const source = ["JOD class update", u.levelLabel, u.month].filter(Boolean).join(" · ");
      for (const chunkText of splitIntoChunks(`${u.title}. ${u.text}`)) {
        allChunks.push({ source, page: null, level: u.level, kind: "class-update", text: chunkText });
        count++;
      }
    }
    console.log(`JOD class updates: ${updates.length} updates, ${count} chunks`);
  } else if (!INCLUDE_CLASS_UPDATES) {
    console.log("JOD class updates: switched off (INCLUDE_CLASS_UPDATES=false)");
  }

  const saved = await replaceAllChunks(allChunks);
  console.log(`\nSaved ${saved} chunks to the database.`);

  console.log("Embedding new chunks (the first run downloads the model)…");
  const books = await syncChunkVectors();
  const questions = await syncQuestionEmbeddings();
  console.log(`Vectors: ${books.total} excerpts (${books.added} new), ${questions.total} saved questions.`);
  console.log("Restart the server so the search uses them.");
  await closeDb();
}

main();
