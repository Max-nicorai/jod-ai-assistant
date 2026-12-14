// Turn JOD's class updates export (PDF) into clean, name-free teaching notes for the AI.
//
// Run with:  npm run class-updates      (then `npm run ingest` to add them to the search library)
// Input:     sources/class_updates/*.pdf            the export from the JOD app (400 updates)
//            sources/class_updates/names-to-remove.txt   people's names to remove
// Output:    data/class-updates.json                one clean entry per useful update
//
// What it does, in order:
//   1. Reads the PDF and splits it into updates ("Update 12: <title>", then "Date: … | Class: … | Teacher: … | Status: …").
//   2. Keeps only APPROVED updates with real teaching detail (25+ words), and drops
//      announcements (posted by "Joy Of Drama") and test posts.
//   3. Drops the teacher field and REMOVES PEOPLE'S NAMES from the text (→ "[name]").
//   4. Tags each update with its JOD level (Wonders, Curious, Seekers, Performers) and month.
//
// Privacy: class updates are about real children. Names are removed with a reviewed list;
// update the list whenever JOD shares the official student list. The output stays in data/ (git-ignored).

import fs from "node:fs";
import path from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const DIR = "sources/class_updates";
const NAMES_FILE = path.join(DIR, "names-to-remove.txt");
const OUT_FILE = "data/class-updates.json";
const MIN_WORDS = 25;

const LEVELS = { WONDERS: "Wonders", CURIOUS: "Curious", SEEKERS: "Seekers", PERFORMERS: "Performers" };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

async function pdfText(file) {
  const pdf = await getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise;
  let text = "";
  for (let i = 1; i <= pdf.numPages; i++) {
    const content = await (await pdf.getPage(i)).getTextContent();
    text += content.items.map((it) => it.str + (it.hasEOL ? "\n" : "")).join("") + "\n";
  }
  return text;
}

// "Update 12: Title\nDate: … | Class: … | Teacher: … | Status: …\n<body…>"
function parseUpdates(text) {
  const parts = text.split(/^Update (\d+): /m).slice(1);
  const updates = [];
  for (let i = 0; i < parts.length; i += 2) {
    const [titleLine, ...lines] = parts[i + 1].split("\n");
    const metaLine = lines.find((l) => l.startsWith("Date:")) || "";
    const body = lines.filter((l) => l !== metaLine).join(" ").replace(/\s+/g, " ").trim();
    const m = metaLine.match(/Date:\s*([^|]*)\|\s*Class:\s*([^|]*)\|\s*Teacher:\s*([^|]*)\|\s*Status:\s*(.*)/) || [];
    updates.push({
      number: Number(parts[i]),
      title: titleLine.trim(),
      date: (m[1] || "").trim(),
      className: (m[2] || "").trim(),
      teacher: (m[3] || "").trim(),
      status: (m[4] || "").trim(),
      body,
    });
  }
  return updates;
}

// "In-Studio CURIOUS - 3 - A" → { level: "curious", label: "Curious-3" }
function levelOf(className) {
  const m = className.match(/(WONDERS|CURIOUS|SEEKERS|PERFORMERS)\s*-?\s*(\d+)?/i);
  if (!m) return { level: "", label: "JOD class" };
  const name = LEVELS[m[1].toUpperCase()];
  return { level: name.toLowerCase(), label: m[2] ? `${name}-${m[2]}` : name };
}

function monthOf(date) {
  const m = date.match(/^(\d{4})-(\d{2})/);
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : "";
}

// Build one regex from the names list. Longer names first, so "Elina Saleh Frank" is
// replaced as a whole before "Elina" alone.
function buildNameRemover() {
  if (!fs.existsSync(NAMES_FILE)) {
    console.error(`Missing ${NAMES_FILE}. Refusing to continue: names must be removed first.`);
    process.exit(1);
  }
  const names = fs
    .readFileSync(NAMES_FILE, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"))
    .sort((a, b) => b.length - a.length);
  const escaped = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+"));
  const re = new RegExp(`\\b(?:${escaped.join("|")})\\b`, "g");
  return { count: names.length, remove: (s) => s.replace(re, "[name]") };
}

async function main() {
  const pdfs = fs.readdirSync(DIR).filter((f) => f.toLowerCase().endsWith(".pdf"));
  if (pdfs.length === 0) {
    console.error(`No PDF found in ${DIR}.`);
    process.exit(1);
  }
  const names = buildNameRemover();

  let all = [];
  for (const file of pdfs) all = all.concat(parseUpdates(await pdfText(path.join(DIR, file))));

  const words = (s) => s.split(/\s+/).filter(Boolean).length;
  const skipped = { notApproved: 0, tooShort: 0, announcement: 0, test: 0 };
  const kept = [];
  for (const u of all) {
    if (u.status !== "approved") { skipped.notApproved++; continue; }
    if (/tester/i.test(u.teacher) || /\bTest\b/.test(u.className)) { skipped.test++; continue; }
    if (u.teacher === "Joy Of Drama") { skipped.announcement++; continue; }
    if (words(u.body) < MIN_WORDS) { skipped.tooShort++; continue; }
    const { level, label } = levelOf(u.className);
    kept.push({
      id: `cu-${u.number}`,
      title: names.remove(u.title),
      level, // "wonders" | "curious" | "seekers" | "performers" | ""
      levelLabel: label, // e.g. "Curious-3"
      month: monthOf(u.date), // e.g. "Mar 2026"
      text: names.remove(u.body), // teacher field dropped; names replaced with [name]
    });
  }

  fs.writeFileSync(OUT_FILE, JSON.stringify(kept, null, 1));

  const byLevel = {};
  for (const u of kept) byLevel[u.levelLabel.split("-")[0]] = (byLevel[u.levelLabel.split("-")[0]] || 0) + 1;
  const replaced = kept.reduce((n, u) => n + (u.text.match(/\[name\]/g) || []).length, 0);
  console.log(`Read ${all.length} updates from ${pdfs.length} PDF(s).`);
  console.log(`Kept ${kept.length}. Skipped: ${JSON.stringify(skipped)}`);
  console.log(`By level: ${JSON.stringify(byLevel)}`);
  console.log(`Names list: ${names.count} entries · ${replaced} name mentions replaced with [name]`);
  console.log(`Saved to ${OUT_FILE}. Next: npm run ingest`);
}

main();
