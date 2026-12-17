// Check how well the book search (retrieve.js) finds the right pages. Free: no AI calls.
// Compares the three search modes side by side: keyword only (BM25), meaning only (embeddings), and
// hybrid (both, merged), which is what the app uses.
//
// Run with:  npm run retrieval            (summary)
//            npm run retrieval -- -v      (also show the 5 excerpts each question got in hybrid mode)
//
// Each question in retrieval-questions.json names the book pages that hold its answer.
//   keyword    - uses the same words as the book ("decision alley")
//   paraphrase - same meaning, different words ("two rows calling out reasons for and against")
//   control    - nothing in the library should match well (off-topic / not covered)
// A question passes when one of the 5 excerpts sent to Claude is an expected page.
//
// Needs the vectors: run `npm run embed` first (or start the server once).
// Re-run after every search change (or VECTOR_MIN_SCORE change) and keep it only if the numbers go up.

import fs from "node:fs";
import { indexReady, keywordSearch, retrieve } from "../src/retrieve.js";
import { embedQuery } from "../src/embeddings.js";
import { searchChunks, stats } from "../src/vectorstore.js";
import { closeDb } from "../src/db.js";

const TOP_K = Number(process.env.TOP_K || 5); // the same number assistant.js sends to Claude
const MODES = ["bm25", "vector", "hybrid"];
const verbose = process.argv.includes("-v");
const questions = JSON.parse(fs.readFileSync(new URL("./retrieval-questions.json", import.meta.url), "utf8"));

const s = await stats();
if (s.chunks === 0) {
  console.error("No vectors yet: run `npm run embed` first.");
  await closeDb();
  process.exit(1);
}
console.log(`Vectors: ${s.chunks} excerpts (${s.model})`);
await indexReady(); // load the excerpts from the database for the keyword search

const matches = (chunk, rule) =>
  chunk.source.includes(rule.source) &&
  (!rule.pages || rule.pages.includes(chunk.page)) &&
  (!rule.text || chunk.text.toLowerCase().includes(rule.text.toLowerCase()));

const rankOf = (top, q) => (q.expect.length ? top.findIndex((c) => q.expect.some((r) => matches(c, r))) + 1 : 0); // 0 = not in top 20

const results = [];
for (const q of questions) {
  const r = { ...q, modes: {} };
  for (const mode of MODES) {
    const top = await retrieve(q.question, 20, { mode });
    const rank = rankOf(top, q);
    r.modes[mode] = { top, rank, pass: q.expect.length ? rank > 0 && rank <= TOP_K : null };
  }
  // Raw scores, to see how far off-topic questions are from real ones.
  r.bm25Top = keywordSearch(q.question, 1)[0]?.score ?? 0;
  r.vectorTop = (await searchChunks(await embedQuery(q.question), 1))[0]?.similarity ?? 0; // before VECTOR_MIN_SCORE
  results.push(r);
}

const short = (s) => s.replace("40 plus drama games and strategies — ", "Baldwin ").slice(0, 46);
const cell = (m, q) => (!q.expect.length ? "  -  " : m.rank ? `${m.pass ? "✓" : "✗"} #${String(m.rank).padEnd(2)}` : "✗ -- ");

for (const type of ["keyword", "paraphrase", "control"]) {
  const group = results.filter((r) => r.type === type);
  if (!group.length) continue;
  console.log(`\n=== ${type.toUpperCase()} ===   ${"".padEnd(20)} bm25    vector  hybrid   (rank of the right page)`);
  for (const r of group) {
    const cells = MODES.map((m) => cell(r.modes[m], r).padEnd(8)).join("");
    console.log(`  ${r.id.padEnd(40)} ${cells} bm25 ${r.bm25Top.toFixed(1).padStart(5)}  cos ${r.vectorTop.toFixed(2)}`);
    if (verbose) {
      r.modes.hybrid.top.slice(0, TOP_K).forEach((c, i) =>
        console.log(
          `        S${i + 1} ${short(c.source).padEnd(46)} p.${String(c.page ?? "-").padEnd(4)} bm25 #${c.bm25Rank ?? "-"}  vector #${c.vectorRank ?? "-"}`
        )
      );
    }
  }
}

const rate = (type, mode) => {
  const g = results.filter((r) => r.type === type);
  const ok = g.filter((r) => r.modes[mode].pass).length;
  return `${ok}/${g.length} (${Math.round((100 * ok) / (g.length || 1))}%)`.padEnd(14);
};
console.log(`\nRight page in the top ${TOP_K}:        ${MODES.map((m) => m.padEnd(14)).join("")}`);
console.log(`  keyword questions:    ${MODES.map((m) => rate("keyword", m)).join("")}`);
console.log(`  paraphrase questions: ${MODES.map((m) => rate("paraphrase", m)).join("")}`);

const controls = results.filter((r) => r.type === "control");
if (controls.length) {
  const real = results.filter((r) => r.type !== "control");
  const median = (xs) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
  console.log(
    `  controls' best cosine: ${controls.map((r) => r.vectorTop.toFixed(2)).join(", ")} ` +
      `(real questions' median: ${median(real.map((r) => r.vectorTop)).toFixed(2)}; set VECTOR_MIN_SCORE between them)`
  );
}
await closeDb();
