// The ANSWER LIBRARY (requirement FR5).
//
// Every good answer is saved here. When a teacher asks a question that is
// close to one already answered, for the same age level and class details,
// we serve the saved answer instead of generating a new one. This:
//   • keeps answers consistent and JOD-specific (JOD can review and remove answers)
//   • lets the library grow from real teacher questions
//   • gives instant answers for common questions
//
// Teachers can ask for "another idea": we show the next saved answer for that
// question, or generate a new one, which is also saved. That is how one common
// question collects 3–4 different ideas per age level.
//
// Storage: PostgreSQL (db.js), table library_entries (migrations/001_initial.sql). Counters (served,
// 👍/👎) are changed in the database itself, so two teachers at once never overwrite each other.
//
// "Close to one already answered" is decided by MEANING: every saved question has an embedding (column
// question_embedding, see vectorstore.js), and a new question matches a saved one when their
// cosine similarity is at least MATCH_THRESHOLD (0.9). Measured with bge-small on real library questions:
//   same request, other words   "Where should I begin when teaching voice modulation?"   0.965  ✓
//                               "I have to teach dance. Where do I start?" (vs dancing)  0.953  ✓
//   different topic             session plan on "body language" vs "facial expression"   0.883  ✗
//                               "warm-up game to START" vs "cool-down to END my class"   0.858  ✗
// Serving an answer about the wrong topic is worse than writing a new one, so the bar stays high.
// (Shared key words don't help: the body-language question shares 78% of its words with the facial one.)
// If the vectors can't be used (model not loaded, an error, or an answer saved a moment ago that isn't
// embedded yet), shared key words decide instead, as before (≥ 0.7).

import crypto from "node:crypto";
import { query } from "./db.js";
import { tokenize } from "./retrieve.js";
import { embedQuestion } from "./embeddings.js";
import { searchQuestions, syncQuestionVectors, upsertQuestion } from "./vectorstore.js";

const MATCH_THRESHOLD = Number(process.env.MATCH_THRESHOLD || 0.9); // cosine 0–1: how close in meaning
const WORD_MATCH_THRESHOLD = Number(process.env.WORD_MATCH_THRESHOLD || 0.7); // share of key words (fallback)

const isMatch = ({ cosine, words }) => (cosine === undefined ? words >= WORD_MATCH_THRESHOLD : cosine >= MATCH_THRESHOLD);

// JOD age levels shown in the app's dropdown (from the JOD Orientation curriculum).
export const AGE_LEVELS = [
  { id: "wonders", label: "Wonders (5–7 yrs)" },
  { id: "curious", label: "Curious (7–10 yrs)" },
  { id: "seekers", label: "Seekers (10–14 yrs)" },
  { id: "performers", label: "Performers (14–17 yrs)" },
  { id: "adults", label: "Adults / colleagues" },
];

const iso = (value) => (value instanceof Date ? value.toISOString() : value);

// A row → the entry shape the rest of the code (and /api/library) uses.
const toEntry = (r) => ({
  id: r.id,
  question: r.question,
  details: r.details,
  key: r.details_key,
  answer: r.answer,
  sources: r.sources,
  model: r.model,
  origin: r.origin,
  files: r.files,
  createdAt: iso(r.created_at),
  served: r.served,
  up: r.up,
  down: r.down,
  comments: r.comments,
  hidden: r.hidden,
});

// Every column except the question's vector (long, and only the database compares it).
const COLUMNS = `id, question, details, details_key, answer, sources, model, origin, files,
                 served, up, down, comments, hidden, created_at`;

const load = async (where = "", params = []) =>
  (await query(`SELECT ${COLUMNS} FROM library_entries ${where} ORDER BY created_at`, params)).map(toEntry);

// Two answers are only interchangeable if they were made for the same class details.
export function detailsKey(details = {}) {
  return [details.age, details.classSize, details.minutes, details.goal]
    .map((v) => String(v ?? "").trim().toLowerCase())
    .join("|");
}

// How similar two questions are, from 0 (nothing shared) to 1 (same key words).
function similarity(a, b) {
  const A = new Set(tokenize(a));
  const B = new Set(tokenize(b));
  if (A.size === 0 || B.size === 0) return 0;
  let shared = 0;
  for (const w of A) if (B.has(w)) shared++;
  return shared / Math.sqrt(A.size * B.size);
}

// Hidden by JOD, or more 👎 than 👍 = don't serve it again.
// Answers built on a teacher's attached file only fit that file, so they're never reused either.
const usable = (e) => !e.hidden && e.down <= e.up && !(e.files?.length > 0);

// Meaning similarity of the question to every saved question with these class details: Map(id -> cosine),
// or null when the vectors can't be used right now.
async function meaningScores(question, key, count) {
  try {
    const hits = await searchQuestions(await embedQuestion(question), key, count);
    return new Map(hits.map((h) => [h.id, h.similarity]));
  } catch (err) {
    console.warn(`Library: matching by key words only (${err.message})`);
    return null;
  }
}

/** Saved answers that fit this question + class details, best match first. */
export async function findMatches(question, details, excludeIds = []) {
  const key = detailsKey(details);
  const sameDetails = await load("WHERE details_key = $1", [key]);
  const candidates = sameDetails.filter((e) => usable(e) && !excludeIds.includes(e.id));
  if (candidates.length === 0) return [];

  const meaning = await meaningScores(question, key, sameDetails.length);
  return candidates
    .map((e) => {
      const cosine = meaning?.get(e.id);
      const words = similarity(question, e.question);
      return cosine === undefined
        ? { ...e, cosine, words, score: words, matchedBy: "words" }
        : { ...e, cosine, words, score: cosine, matchedBy: "meaning" };
    })
    .filter(isMatch)
    .sort((a, b) => b.score - a.score || b.up - a.up);
}

// Embed a saved question in the background (a failure only means it's matched by key words for now).
function embedEntry(entry) {
  embedQuestion(entry.question)
    .then((vector) => upsertQuestion(entry.id, vector))
    .catch((err) => console.warn(`Library: couldn't embed question ${entry.id} (${err.message})`));
}

/** Give every saved question a vector (answers saved before embeddings, or after a model change). */
export const syncQuestionEmbeddings = () => syncQuestionVectors();

/** Save a newly generated answer. `origin` is "teacher" (real question) or "seed" (pre-generated). */
export async function addEntry({ question, details, answer, sources, model, origin, files = [] }) {
  const entry = {
    id: crypto.randomUUID(),
    question,
    details: details || {},
    key: detailsKey(details),
    answer,
    sources,
    model,
    origin,
    files, // attachments this answer was built on: [{ id, name, kind }] (empty for normal questions)
    createdAt: new Date().toISOString(),
    served: 0, // how many times it was shown from the library
    up: 0, // 👍 count
    down: 0, // 👎 count
    comments: [],
    hidden: false,
  };
  await saveEntry(entry);
  embedEntry(entry);
  return entry;
}

/** Save an entry exactly as given (new ones, and old ones moved in from library.json). Skips an existing id. */
export async function saveEntry(e) {
  const rows = await query(
    `INSERT INTO library_entries (id, question, details, details_key, answer, sources, model, origin, files,
                                  served, up, down, comments, hidden, created_at)
     VALUES ($1, $2, $3::jsonb, $4, $5, $6::jsonb, $7, $8, $9::jsonb, $10, $11, $12, $13::jsonb, $14, $15)
     ON CONFLICT (id) DO NOTHING RETURNING id`,
    [
      e.id,
      e.question,
      JSON.stringify(e.details || {}),
      e.key ?? detailsKey(e.details),
      e.answer,
      JSON.stringify(e.sources || []),
      e.model ?? null,
      e.origin ?? null,
      JSON.stringify(e.files || []),
      e.served ?? 0,
      e.up ?? 0,
      e.down ?? 0,
      JSON.stringify(e.comments || []),
      Boolean(e.hidden),
      e.createdAt ?? new Date().toISOString(),
    ]
  );
  return rows.length > 0;
}

// One UPDATE … RETURNING: the change happens in the database, so counters never lose a count.
async function update(id, set, params = []) {
  if (typeof id !== "string") return null;
  const [row] = await query(`UPDATE library_entries SET ${set} WHERE id = $1 RETURNING ${COLUMNS}`, [id, ...params]);
  return row ? toEntry(row) : null;
}

export const recordServed = (id) => update(id, "served = served + 1");

export const recordFeedback = (id, useful, comment) =>
  update(
    id,
    `${useful ? "up = up + 1" : "down = down + 1"}${comment ? ", comments = comments || $2::jsonb" : ""}`,
    comment ? [JSON.stringify([{ useful, comment, time: new Date().toISOString() }])] : []
  );

export const setHidden = (id, hidden) => update(id, "hidden = $2", [Boolean(hidden)]);

export const allEntries = () => load();

/** Some entries by id, in the order given (unknown ids are left out). */
export async function entriesById(ids = []) {
  const wanted = ids.filter((id) => typeof id === "string");
  if (wanted.length === 0) return [];
  const rows = await load("WHERE id = ANY($1::text[])", [wanted]);
  const byId = new Map(rows.map((e) => [e.id, e]));
  return wanted.map((id) => byId.get(id)).filter(Boolean);
}
