// Embed the book excerpts and the answer library's saved questions that have no vector yet (both are in
// the database), without reading any PDFs again.
//
// Run with:  npm run embed            only what's missing (normally nothing)
//            npm run embed -- --fresh forget every vector and embed everything again
//
// The server does the same thing in the background when it starts, so you rarely need this. Use it
// after changing EMBED_MODEL in .env (vectors of the old model are made again anyway), or to see the counts.

import { clearVectors, syncChunkVectors, syncQuestionVectors } from "../src/vectorstore.js";
import { MODEL_ID } from "../src/embeddings.js";
import { closeDb } from "../src/db.js";

try {
  if (process.argv.includes("--fresh")) {
    await clearVectors();
    console.log("Forgot every vector.");
  }

  const started = Date.now();
  console.log("Embedding (the first run downloads the model)…");
  const books = await syncChunkVectors();
  console.log(`Book excerpts: ${books.added} embedded`);
  const questions = await syncQuestionVectors();
  console.log(`Saved questions: ${questions.added} embedded`);
  console.log(
    `\n${MODEL_ID}: ${books.total} excerpts, ${questions.total} questions have vectors (${((Date.now() - started) / 1000).toFixed(1)} s)`
  );
} catch (err) {
  console.error(`Embedding stopped: ${err.message}`);
  process.exitCode = 1;
} finally {
  await closeDb();
}
