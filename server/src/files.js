// Teacher file attachments: receive, check, store, and prepare files for Claude.
//
// A teacher attaches a file (e.g. a 50-page script PDF, a poem in Word, a photo of a worksheet) and asks
// "make a 30-minute lesson from this". The flow:
//
//   browser ──POST /api/files──► multer saves it to  server/uploads/<random-id>.<ext>
//                                 registerUpload() checks it really is that type (reads the first bytes),
//                                 counts PDF pages, extracts Word text; its record goes to the database (uploads table)
//                                 PDFs are also uploaded ONCE to Anthropic's Files API (in the background)
//   browser ──POST /api/ask { fileIds }──► toClaudeContent() turns each file into a Claude content block
//
// Supported: PDF (up to 32 MB / 60 pages), Word .docx, .txt/.md and images (up to 5 MB).
//   • PDFs: sent as a reference to the copy in Anthropic's Files API ({ type: "file", file_id }).
//     Big PDFs can't go inside the question itself: a Claude request is limited to 32 MB, and three
//     large PDFs as base64 would be far bigger. With the Files API the request only carries the id.
//     Claude reads the PDF natively (text and page images), so scanned PDFs work too.
//   • Images: sent inside the request (base64), they're small.
//   • Word files are converted to plain text with mammoth; text files are read as text.
//
// Safety rules:
//   • The stored file name is a random id, never the teacher's file name (no path tricks, no clashes).
//   • The type is decided by the extension AND the file's first bytes ("magic numbers"), not by what
//     the browser claims, so a renamed .exe can't get in.
//   • Size, page and count limits keep answers fast and affordable (each PDF page costs input tokens).
//   • Uploads are never served back publicly: only the browser that uploaded a file can open it again
//     (from its history, GET /api/files/:id). Copies on Anthropic expire after 30 days automatically
//     and are deleted when the teacher removes the file.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import multer from "multer";
import mammoth from "mammoth";
import Anthropic, { toFile } from "@anthropic-ai/sdk";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { query } from "./db.js";

export const UPLOAD_DIR = "uploads"; // server/uploads/
const MB = 1024 * 1024;

// Limits (the PDF ones can be changed in .env without touching code).
export const LIMITS = {
  maxPdfBytes: Number(process.env.MAX_PDF_MB || 32) * MB, // big scanned PDFs are often 10–30 MB
  maxPdfPages: Number(process.env.MAX_PDF_PAGES || 60), // teachers' scripts and workbooks: 40–60 pages
  maxOtherBytes: 5 * MB, // images, Word and text files (Claude's image limit is 5 MB)
  maxFilesPerQuestion: 3,
  maxTextChars: 30_000, // Word/text files longer than this are cut (about 10 pages)
};
const ANTHROPIC_FILE_DAYS = 30; // copies on Anthropic delete themselves after this

// Extension → what we accept. `kind` decides how the file is sent to Claude.
const TYPES = {
  ".pdf": { kind: "pdf", mime: "application/pdf" },
  ".docx": { kind: "docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
  ".txt": { kind: "text", mime: "text/plain" },
  ".md": { kind: "text", mime: "text/markdown" },
  ".jpg": { kind: "image", mime: "image/jpeg" },
  ".jpeg": { kind: "image", mime: "image/jpeg" },
  ".png": { kind: "image", mime: "image/png" },
  ".gif": { kind: "image", mime: "image/gif" },
  ".webp": { kind: "image", mime: "image/webp" },
};
export const ACCEPTED_EXTENSIONS = Object.keys(TYPES);

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const client = new Anthropic(); // reads ANTHROPIC_API_KEY, like assistant.js

// ---------- records (database table "uploads"; the files themselves stay in server/uploads/) ----------

const iso = (value) => (value instanceof Date ? value.toISOString() : value);

const toRecord = (r) => ({
  id: r.id,
  name: r.name,
  kind: r.kind,
  mime: r.mime,
  size: r.size,
  storedAs: r.stored_as,
  uploadedAt: iso(r.uploaded_at),
  clientId: r.client_id,
  ...(r.pages != null ? { pages: r.pages } : {}),
  ...(r.chars != null ? { chars: r.chars } : {}),
  ...(r.preview != null ? { preview: r.preview } : {}),
  ...(r.anthropic_file_id ? { anthropicFileId: r.anthropic_file_id, anthropicExpiresAt: iso(r.anthropic_expires_at) } : {}),
});

/** Save a file's record (new uploads, and old ones moved in from uploads.json). Skips an existing id. */
export async function saveRecord(r) {
  const rows = await query(
    `INSERT INTO uploads (id, client_id, name, kind, mime, size, stored_as, pages, chars, preview,
                          anthropic_file_id, anthropic_expires_at, uploaded_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     ON CONFLICT (id) DO NOTHING RETURNING id`,
    [
      r.id,
      r.clientId ?? null,
      r.name,
      r.kind,
      r.mime,
      r.size,
      r.storedAs,
      r.pages ?? null,
      r.chars ?? null,
      r.preview ?? null,
      r.anthropicFileId ?? null,
      r.anthropicExpiresAt ?? null,
      r.uploadedAt ?? new Date().toISOString(),
    ]
  );
  return rows.length > 0;
}

async function findRecord(id) {
  if (typeof id !== "string") return null;
  const [row] = await query("SELECT * FROM uploads WHERE id = $1", [id]);
  return row ? toRecord(row) : null;
}

// ---------- receiving uploads (multer) ----------

// Browsers send file names as raw bytes that multer reads as latin1; turn them back into proper text
// (so "कविता.pdf" or "Poem – v2.pdf" display correctly), and strip anything odd.
function cleanName(raw) {
  const name = Buffer.from(raw || "file", "latin1").toString("utf8");
  return name.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, "").trim().slice(0, 120) || "file";
}

const storage = multer.diskStorage({
  destination: UPLOAD_DIR,
  filename: (req, file, done) => {
    const ext = path.extname(file.originalname).toLowerCase();
    done(null, `${crypto.randomUUID()}${ext}`); // random id: never the teacher's file name
  },
});

/** Express middleware: accepts ONE file in the form field "file" (size checked per type afterwards). */
export const receiveFile = multer({
  storage,
  limits: { fileSize: Math.max(LIMITS.maxPdfBytes, LIMITS.maxOtherBytes), files: 1 },
  fileFilter: (req, file, done) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!TYPES[ext]) return done(new UploadError(`This file type isn't supported. Use PDF, Word, text or an image.`));
    done(null, true);
  },
}).single("file");

export class UploadError extends Error {}

// ---------- checking a stored file is really what it says ----------

function startsWith(buf, bytes) {
  return bytes.every((b, i) => buf[i] === b);
}

function looksLike(kind, ext, buf) {
  switch (kind) {
    case "pdf":
      return startsWith(buf, [0x25, 0x50, 0x44, 0x46]); // "%PDF"
    case "docx":
      return startsWith(buf, [0x50, 0x4b, 0x03, 0x04]); // "PK.." (a .docx is a zip file)
    case "text":
      return !buf.includes(0); // text files don't contain zero bytes
    case "image":
      if (ext === ".png") return startsWith(buf, [0x89, 0x50, 0x4e, 0x47]);
      if (ext === ".gif") return startsWith(buf, [0x47, 0x49, 0x46, 0x38]);
      if (ext === ".webp") return startsWith(buf, [0x52, 0x49, 0x46, 0x46]) && buf.subarray(8, 12).toString() === "WEBP";
      return startsWith(buf, [0xff, 0xd8, 0xff]); // JPEG
    default:
      return false;
  }
}

async function pdfInfo(filePath) {
  const pdf = await getDocument({ data: new Uint8Array(fs.readFileSync(filePath)), verbosity: 0 }).promise;
  let preview = "";
  for (let i = 1; i <= Math.min(pdf.numPages, 3) && preview.length < 2000; i++) {
    const content = await (await pdf.getPage(i)).getTextContent();
    preview += content.items.map((it) => it.str).join(" ") + " ";
  }
  return { pages: pdf.numPages, preview: preview.replace(/\s+/g, " ").trim().slice(0, 2000) };
}

const mb = (bytes) => `${Math.round(bytes / MB)} MB`;

/**
 * Called after multer has saved the file. Checks it, extracts text where needed, records it.
 * Deletes the file and throws UploadError if anything is wrong.
 * `clientId` = the uploading browser (see index.js): only that browser can open the file again later.
 */
export async function registerUpload(file, clientId = null) {
  const ext = path.extname(file.filename).toLowerCase();
  const { kind, mime } = TYPES[ext];
  const filePath = path.join(UPLOAD_DIR, file.filename);
  const fail = (message) => {
    fs.rmSync(filePath, { force: true });
    throw new UploadError(message);
  };

  if (file.size === 0) fail("The file is empty.");
  if (kind !== "pdf" && file.size > LIMITS.maxOtherBytes) {
    fail(`Images, Word and text files must be under ${mb(LIMITS.maxOtherBytes)}. PDFs can be up to ${mb(LIMITS.maxPdfBytes)}.`);
  }
  const head = Buffer.alloc(16);
  const fd = fs.openSync(filePath, "r");
  fs.readSync(fd, head, 0, 16, 0);
  fs.closeSync(fd);
  if (!looksLike(kind, ext, kind === "text" ? fs.readFileSync(filePath) : head)) {
    fail(`This doesn't look like a real ${ext} file.`);
  }

  const record = {
    id: path.basename(file.filename, ext),
    name: cleanName(file.originalname),
    kind,
    mime,
    size: file.size,
    storedAs: file.filename, // server/uploads/<storedAs>
    uploadedAt: new Date().toISOString(),
    clientId, // the browser that uploaded it (never sent back to the browser)
  };

  try {
    if (kind === "pdf") {
      const { pages, preview } = await pdfInfo(filePath);
      if (pages > LIMITS.maxPdfPages) fail(`This PDF has ${pages} pages; the limit is ${LIMITS.maxPdfPages}.`);
      record.pages = pages;
      record.preview = preview;
    } else if (kind === "docx" || kind === "text") {
      const text =
        kind === "docx" ? (await mammoth.extractRawText({ path: filePath })).value : fs.readFileSync(filePath, "utf8");
      const clean = text.replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
      if (!clean) fail("No readable text was found in this file.");
      // Save the extracted text next to the original, so we don't convert it again on every question.
      fs.writeFileSync(path.join(UPLOAD_DIR, `${record.id}.txt.extracted`), clean);
      record.chars = clean.length;
      record.preview = clean.slice(0, 2000);
    }
  } catch (err) {
    if (err instanceof UploadError) throw err;
    fail("This file couldn't be read. It may be damaged or password-protected.");
  }

  try {
    await saveRecord(record);
  } catch (err) {
    fs.rmSync(filePath, { force: true });
    fs.rmSync(path.join(UPLOAD_DIR, `${record.id}.txt.extracted`), { force: true });
    throw err; // the database is down: a server error, not the teacher's file
  }

  // Start sending PDFs to Anthropic now, so asking is quick later. If it fails here,
  // it's simply retried when the teacher asks.
  if (kind === "pdf") ensureOnAnthropic(record).catch((e) => console.warn(`Files API upload failed for ${record.id}:`, e.message));

  return publicInfo(record);
}

// What the browser is allowed to know about a file (no paths, no Anthropic ids).
export const publicInfo = (r) => ({ id: r.id, name: r.name, kind: r.kind, size: r.size, pages: r.pages ?? null });

/** Look up files by id, in the order given (unknown ids are ignored). */
export async function getFiles(ids = []) {
  const wanted = [...new Set(ids.filter((id) => typeof id === "string"))];
  if (wanted.length === 0) return [];
  const rows = await query("SELECT * FROM uploads WHERE id = ANY($1::text[])", [wanted]);
  const byId = new Map(rows.map((r) => [r.id, toRecord(r)]));
  return wanted.map((id) => byId.get(id)).filter(Boolean);
}

// Files uploaded before history existed have no clientId; anyone could remove those (as before).
const ownedBy = (record, clientId) => !record.clientId || record.clientId === clientId;

/**
 * The stored copy of a file, for the browser that uploaded it (opening it from the history).
 * Returns { filePath, name, mime, kind } or null when it doesn't exist, isn't this browser's,
 * or was uploaded before history existed (no owner recorded, so it stays private).
 */
export async function fileForClient(clientId, id) {
  const record = await findRecord(id);
  if (!record || !record.clientId || record.clientId !== clientId) return null;
  const filePath = path.resolve(UPLOAD_DIR, record.storedAs);
  if (!fs.existsSync(filePath)) return null;
  return { filePath, name: record.name, mime: record.mime, kind: record.kind };
}

/** Remove an upload (the teacher removed it before asking): local copy, extracted text, and Anthropic copy. */
export async function deleteFile(id, clientId = null) {
  const record = await findRecord(id);
  if (!record || !ownedBy(record, clientId)) return false;
  await query("DELETE FROM uploads WHERE id = $1", [id]);
  fs.rmSync(path.join(UPLOAD_DIR, record.storedAs), { force: true });
  fs.rmSync(path.join(UPLOAD_DIR, `${record.id}.txt.extracted`), { force: true });
  if (record.anthropicFileId) client.files.delete(record.anthropicFileId).catch(() => {}); // expires anyway
  return true;
}

// ---------- Anthropic Files API (PDFs) ----------

const inFlight = new Map(); // id → upload promise, so the background upload and a question don't upload twice

/** Make sure this PDF has a live copy on Anthropic; returns its file_id. */
function ensureOnAnthropic(record) {
  const fresh = record.anthropicFileId && new Date(record.anthropicExpiresAt) > new Date(Date.now() + 60 * 60 * 1000);
  if (fresh) return Promise.resolve(record.anthropicFileId);
  if (inFlight.has(record.id)) return inFlight.get(record.id);

  const job = (async () => {
    const filePath = path.join(UPLOAD_DIR, record.storedAs);
    const uploaded = await client.files.upload({
      file: await toFile(fs.createReadStream(filePath), record.name, { type: "application/pdf" }),
      expires_in_seconds: ANTHROPIC_FILE_DAYS * 24 * 60 * 60,
    });
    const expiresAt = new Date(Date.now() + ANTHROPIC_FILE_DAYS * 24 * 60 * 60 * 1000).toISOString();
    await query("UPDATE uploads SET anthropic_file_id = $2, anthropic_expires_at = $3 WHERE id = $1", [record.id, uploaded.id, expiresAt]);
    record.anthropicFileId = uploaded.id;
    record.anthropicExpiresAt = expiresAt;
    return uploaded.id;
  })().finally(() => inFlight.delete(record.id));

  inFlight.set(record.id, job);
  return job;
}

// ---------- preparing files for Claude ----------

/** A short piece of the file's text, added to the library search so excerpts match its topic. */
export function searchHint(record) {
  return (record.preview || "").slice(0, 600);
}

/**
 * Turn one stored file into a Claude content block.
 *   PDF   → a "document" block pointing at the Anthropic Files API copy (Claude reads text + page images)
 *   image → an "image" block (base64)
 *   Word / text → a text block with the extracted text
 */
export async function toClaudeContent(record) {
  const filePath = path.join(UPLOAD_DIR, record.storedAs);
  if (record.kind === "pdf") {
    const fileId = await ensureOnAnthropic(record);
    return { type: "document", source: { type: "file", file_id: fileId }, title: record.name };
  }
  if (record.kind === "image") {
    return {
      type: "image",
      source: { type: "base64", media_type: record.mime, data: fs.readFileSync(filePath).toString("base64") },
    };
  }
  let text = fs.readFileSync(path.join(UPLOAD_DIR, `${record.id}.txt.extracted`), "utf8");
  if (text.length > LIMITS.maxTextChars) text = text.slice(0, LIMITS.maxTextChars) + "\n[…file shortened…]";
  return { type: "text", text: `<attached_file name="${record.name}">\n${text}\n</attached_file>` };
}
