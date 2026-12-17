// Copy the data the app kept in JSON files (before the database) into PostgreSQL, once:
//   data/history.json   → threads, answers, answer_edits
//   data/library.json   → library_entries
//   data/uploads.json   → uploads
//   data/requests.jsonl → requests (the cost log)
//   data/documents.json → documents (the list of books)
//   data/chunks.json    → chunks (the book excerpts); their vectors are made again by the server on its
//                         next start (or `npm run embed`), so the old data/vectors/ folder isn't needed
// Safe to run again: anything already in the database is skipped (the books and excerpts are only copied
// while those tables are still empty, so a book removed since then doesn't come back). The JSON files are
// left as they are (a backup); the app doesn't read them any more.
//   npm run import-json
import fs from "node:fs";
import crypto from "node:crypto";
import { closeDb, query } from "../src/db.js";
import { importThread } from "../src/history.js";
import { saveEntry } from "../src/library.js";
import { saveRecord } from "../src/files.js";
import { replaceAllChunks } from "../src/knowledge.js";

const readJson = (file, fallback) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : fallback);

const isEmpty = async (table) => (await query(`SELECT 1 FROM ${table} LIMIT 1`)).length === 0;

async function importDocuments() {
  const meta = readJson("data/documents.json", {});
  const files = Object.keys(meta);
  if (!(await isEmpty("documents"))) return "books: skipped, the database already has them";
  for (const file of files) {
    const m = meta[file] || {};
    await query(
      `INSERT INTO documents (file, pages, text_pages, added_at, indexed_at, removed_at)
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (file) DO NOTHING`,
      [file, m.pages ?? null, m.textPages ?? null, m.addedAt ?? null, m.indexedAt ?? null, m.removedAt ?? null]
    );
  }
  return `books: ${files.length} added`;
}

async function importChunks() {
  const chunks = readJson("data/chunks.json", []);
  if (!(await isEmpty("chunks"))) return "book excerpts: skipped, the database already has them";
  // In the file's order (a chunk's id was its position). Keys are made for chunks saved before keys existed.
  const ordered = [...chunks].sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
  const saved = await replaceAllChunks(ordered);
  return `book excerpts: ${saved} of ${chunks.length} added (vectors: made by the server on its next start, or \`npm run embed\`)`;
}

async function importHistory() {
  const threads = readJson("data/history.json", []);
  let added = 0;
  for (const t of threads) {
    const thread = {
      ...t,
      clientId: t.clientId || "unknown",
      details: t.details || {},
      files: t.files || [],
      createdAt: t.createdAt || new Date().toISOString(),
      updatedAt: t.updatedAt || t.createdAt || new Date().toISOString(),
      // Answers saved before answers had ids get one now (so they can be changed and downloaded too).
      answers: (t.answers || []).map((a) => ({ ...a, id: a.id || crypto.randomUUID(), createdAt: a.createdAt || t.createdAt })),
    };
    if (await importThread(thread)) added++;
  }
  return `history: ${added} of ${threads.length} conversations added`;
}

async function importLibrary() {
  const entries = readJson("data/library.json", []);
  let added = 0;
  for (const e of entries) if (await saveEntry(e)) added++;
  return `answer library: ${added} of ${entries.length} answers added`;
}

async function importUploads() {
  const records = readJson("data/uploads.json", []);
  let added = 0;
  for (const r of records) if (await saveRecord(r)) added++;
  return `uploaded files: ${added} of ${records.length} records added`;
}

async function importRequests() {
  const file = "data/requests.jsonl";
  if (!fs.existsSync(file)) return "cost log: no file";
  const lines = fs.readFileSync(file, "utf8").split("\n").filter((l) => l.trim());
  let added = 0;
  for (const line of lines) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue; // a half-written last line
    }
    const usage = entry.usage || {};
    const kind = entry.reviseOf ? "revise" : entry.followUpOf ? "follow-up" : entry.fromLibrary ? "library" : "ask";
    // Each old line has its own time: skip lines already imported.
    const rows = await query(
      `INSERT INTO requests (created_at, kind, question, off_topic, input_tokens, output_tokens,
                             cache_read_tokens, cache_write_tokens, entry)
       SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb
       WHERE NOT EXISTS (SELECT 1 FROM requests WHERE entry->>'time' = $10)
       RETURNING id`,
      [
        entry.time,
        kind,
        entry.question ?? null,
        entry.offTopic ?? null,
        usage.input_tokens ?? null,
        usage.output_tokens ?? null,
        usage.cache_read_input_tokens ?? null,
        usage.cache_creation_input_tokens ?? null,
        line,
        entry.time,
      ]
    );
    added += rows.length;
  }
  return `cost log: ${added} of ${lines.length} requests added`;
}

try {
  for (const step of [importHistory, importLibrary, importUploads, importRequests, importDocuments, importChunks]) {
    console.log(await step());
  }
  console.log("Done. The JSON files are kept as a backup; the app now uses the database.");
} catch (err) {
  console.error(`Import stopped: ${err.message}`);
  process.exitCode = 1;
} finally {
  await closeDb();
}
