// Show what each search finds for ONE question: keyword only, meaning only, and hybrid (what the app
// sends to Claude). Free: no AI calls, nothing is saved. Handy for demos and for checking a question.
//
// Run with:  npm run search -- "How do I run a decision alley?"
//            npm run search -- "..." --text     (also print the start of each excerpt)

import { indexReady, keywordSearch, retrieve } from "../src/retrieve.js";
import { closeDb } from "../src/db.js";

const showText = process.argv.includes("--text");
const question = process.argv
  .slice(2)
  .filter((a) => a !== "--text")
  .join(" ")
  .trim();
if (!question) {
  console.error('Usage: npm run search -- "your question"');
  process.exit(1);
}

const TOP_K = Number(process.env.TOP_K || 5);
const name = (c) =>
  `${c.source.replace("40 plus drama games and strategies — ", "Baldwin ").slice(0, 44)}${c.page ? `, p.${c.page}` : ""}`;

await indexReady(); // load the excerpts from the database
console.log(`\nQuestion: "${question}"\n`);
for (const [mode, title] of [
  ["bm25", "KEYWORD search only (BM25: shared words)"],
  ["vector", "MEANING search only (embeddings + pgvector)"],
  ["hybrid", "HYBRID (what the app sends to Claude)"],
]) {
  // Keyword mode uses keywordSearch directly so the real BM25 score is shown (retrieve() reports fused scores).
  const hits = mode === "bm25" ? keywordSearch(question, TOP_K) : await retrieve(question, TOP_K, { mode });
  console.log(`── ${title}`);
  if (!hits.length) console.log("   (nothing found)");
  hits.forEach((c, i) => {
    const how =
      mode === "hybrid"
        ? `keyword #${c.bm25Rank ?? "-"}  meaning #${c.vectorRank ?? "-"}`
        : mode === "vector"
          ? `similarity ${c.similarity.toFixed(2)}`
          : `score ${c.score.toFixed(1)}`;
    console.log(`   S${i + 1}  ${name(c).padEnd(52)} ${how}`);
    if (showText) console.log(`       ${c.text.slice(0, 140).replace(/\s+/g, " ")}…`);
  });
  console.log();
}
await closeDb();
