// STEP 0 (only for scanned PDFs): read text out of page *images* with OCR.
//
// Some PDFs are just photos/scans of book pages, so they contain no real text
// and the AI can't use them. For each of those PDFs, src/knowledge.js:
//   1. draws each page as an image (pdfjs + @napi-rs/canvas)
//   2. reads the words in the image with OCR (tesseract.js, runs locally, free)
//   3. saves the text to  sources/ocr/<file name>.json, every 10 pages
// Then `npm run ingest` uses that text for pages that had none. (The Documents page does this by itself.)
//
// Run with:  npm run ocr                 (all scanned PDFs, skips pages already read)
//            npm run ocr -- "part1" 1    (only files matching "part1", only page 1: quick test, nothing is saved)
// It is slow (a few seconds per page), but each page is only read once: if you stop it, run it again to carry on.

import fs from "node:fs";
import path from "node:path";
import { SOURCES_DIR, extractPages, ocrReader, openPdf } from "../src/knowledge.js";

const [filter, onlyPage] = process.argv.slice(2);

async function hasTextLayer(pdf) {
  // Check the first few pages: if none has real text, treat the PDF as scanned.
  for (let i = 1; i <= Math.min(3, pdf.numPages); i++) {
    const content = await (await pdf.getPage(i)).getTextContent();
    if (content.items.map((it) => it.str).join("").trim().length > 50) return true;
  }
  return false;
}

// Quick test: read one page and show what OCR made of it.
async function tryPage(file, pdf, pageNumber) {
  const reader = await ocrReader.start();
  const { text, confidence } = await reader.read(pdf, pageNumber);
  await reader.stop();
  console.log(`${file}: page ${pageNumber}/${pdf.numPages} (confidence ${confidence}%)\n\n${text.slice(0, 1500)}\n`);
}

const files = fs
  .readdirSync(SOURCES_DIR)
  .filter((f) => f.toLowerCase().endsWith(".pdf"))
  .filter((f) => !filter || f.toLowerCase().includes(filter.toLowerCase()));

for (const file of files) {
  const pdf = await openPdf(fs.readFileSync(path.join(SOURCES_DIR, file)));
  const scanned = !(await hasTextLayer(pdf));
  if (scanned && onlyPage) await tryPage(file, pdf, Number(onlyPage));
  await pdf.loadingTask.destroy();
  if (!scanned) console.log(`${file}: has real text, no OCR needed`);
  if (!scanned || onlyPage) continue;

  let read = 0;
  await extractPages(file, {
    ocrMissing: true,
    onPage: ({ done, total, ocrPages }) => {
      if (ocrPages > read) console.log(`${file}: page ${done}/${total}`);
      read = ocrPages;
    },
  });
  console.log(`${file}: ${read ? `done, ${read} page${read === 1 ? "" : "s"} read now` : "already done, skipping"}`);
}
