// STEP 2 of the pipeline: find the library passages that best match a question.
//
// HYBRID search, two searches merged into one ranking:
//
//   question ─┬─► keyword search (BM25, below)      finds exact names: "decision alley", "hot-seating"
//             └─► meaning search (embeddings.js +   finds the same idea in other words: "two rows of
//                 vectorstore.js, LanceDB)           students calling out reasons for and against"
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

// The keyword index: every chunk's words, plus how many chunks contain each word.
// Built when the app starts, and rebuilt by loadIndex() whenever the Documents page adds or
// removes a book, so new books are searchable straight away without restarting the server.
// (The meaning index lives in LanceDB and is kept in step by vectorstore.syncChunkVectors.)
let chunks = [];
let byKey = new Map(); // chunk key -> chunk, to turn vector search results back into excerpts
let docTokens = [];
let avgLen = 1;
let docFreq = new Map(); // how many chunks contain each word
export let chunkCount = 0;

export function loadIndex(list = readChunks()) {
  const tokens = list.map((c) => tokenize(c.text));
  const freq = new Map();
  for (const t of tokens) {
    for (const word of new Set(t)) freq.set(word, (freq.get(word) || 0) + 1);
  }
  const keys = new Map();
  for (const c of list) if (!keys.has(c.key)) keys.set(c.key, c);
  // Swap everything in at once, so a search never sees half an index.
  chunks = list;
  byKey = keys;
  docTokens = tokens;
  avgLen = tokens.reduce((sum, t) => sum + t.length, 0) / (tokens.length || 1) || 1;
  docFreq = freq;
  chunkCount = list.length;
  return chunkCount;
}

loadIndex();

/** All chunks currently searched (read-only). */
export const getChunks = () => chunks;

// ---------- keyword search (BM25) ----------

const K1 = 1.5; // standard BM25 settings
const B = 0.75;

function score(queryWords, i) {
  const tokens = docTokens[i];
  let total = 0;
  for (const word of queryWords) {
    const tf = tokens.filter((t) => t === word).length;
    if (tf === 0) continue;
    const df = docFreq.get(word) || 0;
    const idf = Math.log(1 + (chunks.length - df + 0.5) / (df + 0.5)); // rare words count more
    total += idf * ((tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * tokens.length) / avgLen)));
  }
  return total;
}

/** Keyword search only: the top `k` chunks by BM25 score, best first. */
export function keywordSearch(question, k = 5) {
  const queryWords = [...new Set(tokenize(question))];
  return chunks
    .map((chunk, i) => ({ ...chunk, score: score(queryWords, i) }))
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}

// ---------- meaning search (embeddings + LanceDB) ----------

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
    .filter((h) => h.similarity >= VECTOR_MIN_SCORE && byKey.has(h.key)) // skip vectors of removed books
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
