// Copy the data the app kept in JSON files (before the database) into PostgreSQL, once:
//   data/history.json   → threads, answers, answer_edits
//   data/library.json   → library_entries
//   data/uploads.json   → uploads
//   data/requests.jsonl → requests (the cost log)
// Safe to run again: anything already in the database is skipped. The JSON files are left as they
// are (a backup); the app doesn't read them any more.
//   npm run import-json
import fs from "node:fs";
import crypto from "node:crypto";
import { closeDb, query } from "../src/db.js";
import { importThread } from "../src/history.js";
import { saveEntry } from "../src/library.js";
import { saveRecord } from "../src/files.js";

const readJson = (file, fallback) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : fallback);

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
  for (const step of [importHistory, importLibrary, importUploads, importRequests]) console.log(await step());
  console.log("Done. The JSON files are kept as a backup; the app now uses the database.");
} catch (err) {
  console.error(`Import stopped: ${err.message}`);
  process.exitCode = 1;
} finally {
  await closeDb();
}
