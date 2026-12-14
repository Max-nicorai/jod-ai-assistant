// EMBEDDINGS: turn text into a list of numbers (a "vector") that captures its meaning, so that
// "two rows of students calling out reasons for and against" lands close to a passage about
// "decision alley" even though they share almost no words.
//
// The model runs inside this Node process (transformers.js + ONNX): no API key, nothing leaves
// the server. The first run downloads it once (~35 MB) into server/models/.
//
//   EMBED_MODEL     default Xenova/bge-small-en-v1.5 (384 numbers per text, English)
//   EMBED_PROVIDER  "local" (default) or "fake": a tiny word-count embedder the tests use, so they
//                   run offline and in milliseconds. Never use "fake" for real answers.
//
// This is the only file that knows which model is used. vectorstore.js stores MODEL_ID next to every
// vector, so changing the model makes it rebuild the vectors instead of mixing two models.

import { tokenize } from "./retrieve.js";

const PROVIDER = process.env.EMBED_PROVIDER || "local";
const MODEL = process.env.EMBED_MODEL || "Xenova/bge-small-en-v1.5";
const FAKE_DIMS = 256;
const BATCH = 32; // texts per model call: bigger is faster, but uses more memory

// bge models search better when the QUESTION (not the passages) starts with this instruction.
const QUERY_PREFIX =
  PROVIDER !== "fake" && /bge-.*-en/i.test(MODEL) ? "Represent this sentence for searching relevant passages: " : "";

export const MODEL_ID = PROVIDER === "fake" ? `fake-${FAKE_DIMS}` : MODEL;

// ---------- the real model (loaded once, on first use) ----------

let extractor = null;

async function loadModel() {
  extractor ??= (async () => {
    const { pipeline, env } = await import("@huggingface/transformers");
    env.cacheDir = process.env.MODELS_DIR || "models/";
    return pipeline("feature-extraction", MODEL, { dtype: "q8" });
  })().catch((err) => {
    extractor = null; // let a later call try again
    throw err;
  });
  return extractor;
}

async function embedLocal(texts) {
  const model = await loadModel();
  const vectors = [];
  for (let i = 0; i < texts.length; i += BATCH) {
    // bge uses the [CLS] token as the sentence vector; normalized, so cosine = dot product.
    const out = await model(texts.slice(i, i + BATCH), { pooling: "cls", normalize: true });
    vectors.push(...out.tolist());
  }
  return vectors;
}

// ---------- the fake embedder for tests ----------

// Each word adds 1 to one of FAKE_DIMS slots (picked by a hash of the word); then normalized.
// Cosine between two such vectors behaves like "how many key words do they share".
function embedFake(texts) {
  return texts.map((text) => {
    const v = new Array(FAKE_DIMS).fill(0);
    for (const word of new Set(tokenize(text))) {
      let h = 2166136261;
      for (const ch of word) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
      v[(h >>> 0) % FAKE_DIMS] += 1;
    }
    const len = Math.hypot(...v) || 1;
    return v.map((x) => x / len);
  });
}

const embed = (texts) => (PROVIDER === "fake" ? Promise.resolve(embedFake(texts)) : embedLocal(texts));

/** Vectors for book passages / saved questions (what gets stored). */
export const embedPassages = (texts) => embed(texts);

/** The vector for a teacher's question (what gets searched with). */
export async function embedQuery(text) {
  const [vector] = await embed([QUERY_PREFIX + text]);
  return vector;
}

/** Vector for comparing two questions with each other (no search instruction: they're the same kind of text). */
export async function embedQuestion(text) {
  const [vector] = await embed([text]);
  return vector;
}

/** Load the model now (at startup), so the first teacher doesn't wait for it. */
export const warmUp = () => (PROVIDER === "fake" ? Promise.resolve() : loadModel());
