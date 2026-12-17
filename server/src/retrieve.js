// STEP 2 of the pipeline: find the library passages that best match a question.
//
// HYBRID search, two searches merged into one ranking:
//
//   question ─┬─► keyword search (BM25, below)      finds exact names: "decision alley", "hot-seating"
//             └─► meaning search (embeddings.js +   finds the same idea in other words: "two rows of
//                 vectorstore.js, pgvector)          students calling out reasons for and against"
//                        │
//                        ▼
//   weighted reciprocal rank fusion: each excerpt scores weight/(60 + its rank) in each list it's in,
//   summed. An excerpt near the top of both lists wins; one found by only one search can still make
//   the top 5. Keyword search counts half as much and brings only its top 10: measured with
//   `npm run retrieval`, equal weights let weak keyword hits push good meaning hits out of the top 5
//   (paraphrased questions 3/14 → 6/14 with these settings, exact-name questions stay at 14/14).
//
// If the meaning search can't run (model not downloaded yet, vectors still building, an error), the
// keyword results are used on their own, so answers never fail because of embeddings.
//
//   RETRIEVAL_MODE    hybrid (default) | bm25 | vector   (the last two are for comparing, see npm run retrieval)
//   VECTOR_MIN_SCORE  how close in meaning (cosine, 0–1) an excerpt must be to count at all

import { readChunks } from "./knowledge.js";
import { embedQuery } from "./embeddings.js";
import { searchChunks } from "./vectorstore.js";

const MODE = process.env.RETRIEVAL_MODE || "hybrid";
// bge-small cosine: real questions' best excerpt scores ~0.65–0.85, off-topic questions ~0.5–0.59.
const VECTOR_MIN_SCORE = Number(process.env.VECTOR_MIN_SCORE || 0.6);
const VECTOR_CANDIDATES = 20; // how many results each search contributes to the merge
const KEYWORD_CANDIDATES = 10;
const KEYWORD_WEIGHT = Number(process.env.HYBRID_KEYWORD_WEIGHT || 0.5); // meaning search's weight is 1
const RRF_K = 60; // the usual constant for reciprocal rank fusion: damps the gap between rank 1 and rank 2
const QUERY_TIMEOUT_MS = 15000; // e.g. the model is still downloading: answer with keyword search instead

// Very common words carry no meaning for search, so we ignore them.
const STOPWORDS = new Set(
  `a an and are as at be but by can do for from has have how i if in into is it its
  me my of on or our shall should so that the their them then there these they this
  to was we what when where which who will with you your i'm i've want need help make
  give some about any all one get like would could just also very`.split(/\s+/)
);

export function tokenize(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w))
    .map((w) => w.replace(/(ing|ies|es|s)$/, "")); // tiny "stemmer": puppets -> puppet
}

// The keyword index, kept in memory: for every word, the chunks it's in and how often (counted once, here,
// so a search only looks at the chunks that contain one of its words and never counts anything again).
// Loaded from the database (table "chunks") the first time it's needed, and loaded again by reloadIndex()
// whenever the Documents page adds or removes a book, so new books are searchable straight away without
// restarting the server. (The meaning index is the chunks' vectors in the database, see vectorstore.js.)
let chunks = [];
let byKey = new Map(); // chunk key -> chunk, to turn vector search results back into excerpts
let postings = new Map(); // word -> [chunk number, times, chunk number, times, …]
let lengths = []; // how many words each chunk has
let avgLen = 1;
let chunkCount = 0;

function loadIndex(list) {
  const words = new Map();
  const sizes = list.map((chunk, i) => {
    const tokens = tokenize(chunk.text);
    const times = new Map();
    for (const word of tokens) times.set(word, (times.get(word) || 0) + 1);
    for (const [word, count] of times) {
      if (!words.has(word)) words.set(word, []);
      words.get(word).push(i, count);
    }
    return tokens.length;
  });
  const keys = new Map();
  for (const c of list) if (!keys.has(c.key)) keys.set(c.key, c);
  // Swap everything in at once, so a search never sees half an index.
  chunks = list;
  byKey = keys;
  postings = words;
  lengths = sizes;
  avgLen = sizes.reduce((sum, n) => sum + n, 0) / (sizes.length || 1) || 1;
  chunkCount = list.length;
  return chunkCount;
}

// Loads run one after another, each reading the table after the one before it has finished, so the last
// load always includes the last change (two quick changes can't leave an older list in place).
let loading = Promise.resolve();
let firstLoad = null;

/** Read the chunks from the database again and swap them in. Resolves to how many there are. */
export function reloadIndex() {
  const run = loading.then(async () => loadIndex(await readChunks()));
  loading = run.catch(() => {});
  return run;
}

/** Resolves once the index has been loaded (the first call loads it; a failed load is tried again next time). */
export function indexReady() {
  firstLoad ??= reloadIndex().catch((err) => {
    firstLoad = null;
    throw err;
  });
  return firstLoad;
}

/** All chunks currently searched (read-only). Call indexReady() first. */
export const getChunks = () => chunks;

// ---------- keyword search (BM25) ----------

const K1 = 1.5; // standard BM25 settings
const B = 0.75;

/** Keyword search only: the top `k` chunks by BM25 score, best first. */
export function keywordSearch(question, k = 5) {
  const scores = new Map(); // chunk number -> score, only for chunks with at least one of the words
  for (const word of new Set(tokenize(question))) {
    const found = postings.get(word);
    if (!found) continue;
    const df = found.length / 2; // how many chunks contain the word
    const idf = Math.log(1 + (chunks.length - df + 0.5) / (df + 0.5)); // rare words count more
    for (let n = 0; n < found.length; n += 2) {
      const i = found[n];
      const tf = found[n + 1];
      scores.set(i, (scores.get(i) || 0) + idf * ((tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * lengths[i]) / avgLen))));
    }
  }
  return [...scores]
    .sort(([i, a], [j, b]) => b - a || i - j) // equal scores: in the library's order
    .slice(0, k)
    .map(([i, score]) => ({ ...chunks[i], score }));
}

// ---------- meaning search (embeddings + pgvector) ----------

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Meaning search only: the top `k` chunks by cosine similarity, best first (throws if it can't run). */
export async function vectorSearch(question, k = 5) {
  const vector = await withTimeout(embedQuery(question), QUERY_TIMEOUT_MS);
  const hits = await searchChunks(vector, k);
  return hits
    .filter((h) => h.similarity >= VECTOR_MIN_SCORE && byKey.has(h.key)) // only chunks the index has loaded
    .map((h) => ({ ...byKey.get(h.key), similarity: h.similarity }));
}

let warnedAt = 0;
function warnFallback(err) {
  if (Date.now() - warnedAt < 60_000) return; // once a minute is enough
  warnedAt = Date.now();
  console.warn(`Search: meaning search unavailable, using keyword search only (${err.message})`);
}

/**
 * The top `k` chunks for a question, best first. Each result has `score` plus `bm25Rank` and
 * `vectorRank` (1 = first, null = not found by that search) so answers can be traced back.
 */
export async function retrieve(question, k = 5, { mode = MODE } = {}) {
  await indexReady();
  // Keyword-only mode (or meaning search unavailable) ranks by BM25 alone, deep enough to fill `k`.
  const keywordDepth = mode === "hybrid" ? KEYWORD_CANDIDATES : Math.max(k, KEYWORD_CANDIDATES);
  const keyword = mode === "vector" ? [] : keywordSearch(question, keywordDepth);
  let semantic = [];
  if (mode !== "bm25") {
    try {
      semantic = await vectorSearch(question, Math.max(k, VECTOR_CANDIDATES));
    } catch (err) {
      warnFallback(err);
    }
  }

  const merged = new Map();
  const add = (list, rankField, weight) =>
    list.forEach((chunk, i) => {
      const entry = merged.get(chunk.key) ?? { ...chunk, score: 0, bm25Rank: null, vectorRank: null };
      entry.score += weight / (RRF_K + i + 1);
      entry[rankField] = i + 1;
      if (rankField === "bm25Rank") entry.bm25Score = chunk.score; // keep the raw BM25 score for the logs
      if (chunk.similarity !== undefined) entry.similarity = chunk.similarity;
      merged.set(chunk.key, entry);
    });
  add(keyword, "bm25Rank", KEYWORD_WEIGHT);
  add(semantic, "vectorRank", 1);

  return [...merged.values()].sort((a, b) => b.score - a.score).slice(0, k);
}

// ---------- terminal log ----------

const LOG_RETRIEVAL = !["0", "false", "off"].includes(String(process.env.LOG_RETRIEVAL ?? "").toLowerCase());

/**
 * Print what the search found for one question, so you can see how confident it was:
 *   cos  = meaning match (cosine similarity, 0–1; below VECTOR_MIN_SCORE the meaning search ignores it)
 *   bm25 = keyword score (no upper limit; higher = more of the question's rare words)
 *   rrf  = the merged score that decides the order
 * Turn it off with LOG_RETRIEVAL=0 in .env.
 */
export function logRetrieval(question, excerpts) {
  if (!LOG_RETRIEVAL) return;
  const q = question.replace(/\s+/g, " ").trim();
  const lines = [
    `[search] "${q.length > 90 ? q.slice(0, 89) + "…" : q}"  (${MODE}, meaning cut-off ${VECTOR_MIN_SCORE})`,
  ];
  if (!excerpts.length) lines.push("  no excerpts found");
  excerpts.forEach((e, i) => {
    const cos = e.similarity !== undefined ? e.similarity.toFixed(3) : "  -  ";
    const bm25 = e.bm25Score !== undefined ? e.bm25Score.toFixed(2).padStart(6) : "     -";
    const found = [e.vectorRank && `meaning #${e.vectorRank}`, e.bm25Rank && `keyword #${e.bm25Rank}`].filter(Boolean).join(", ");
    const where = `${e.source}${e.page ? `, p.${e.page}` : ""}`;
    lines.push(
      `  S${i + 1}  cos ${cos}  bm25 ${bm25}  rrf ${e.score.toFixed(4)}  (${found})  ${where.length > 70 ? where.slice(0, 69) + "…" : where}`
    );
  });
  if (excerpts.length && excerpts.every((e) => !e.vectorRank)) {
    lines.push(`  (no excerpt reached the meaning cut-off, or meaning search was unavailable: keyword results only)`);
  }
  console.log(lines.join("\n"));
}
