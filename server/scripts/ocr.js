// STEP 0 (only for scanned PDFs): read text out of page *images* with OCR.
//
// Some PDFs are just photos/scans of book pages, so they contain no real text
// and the AI can't use them. This script:
//   1. draws each page of those PDFs as an image (pdfjs + @napi-rs/canvas)
//   2. reads the words in the image with OCR (tesseract.js, runs locally, free)
//   3. saves the text to  sources/ocr/<file name>.json
// Then `npm run ingest` uses that text for pages that had none. (The Documents page does this by itself.)
//
// Run with:  npm run ocr                 (all scanned PDFs, skips ones already done)
//            npm run ocr -- "part1" 1    (only files matching "part1", only page 1: quick test)
// It is slow (a few seconds per page), but you only run it once per document.

import fs from "node:fs";
import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { createWorker } from "tesseract.js";
import { openPdf } from "../src/knowledge.js"; // opens PDFs with the JBIG2 image decoder found correctly

const SOURCES_DIR = "sources";
const OCR_DIR = path.join(SOURCES_DIR, "ocr");
const SCALE = 2.5; // render pages larger than normal: sharper image = better OCR

const [filter, onlyPage] = process.argv.slice(2);

async function hasTextLayer(pdf) {
  // Check the first few pages: if none has real text, treat the PDF as scanned.
  for (let i = 1; i <= Math.min(3, pdf.numPages); i++) {
    const content = await (await pdf.getPage(i)).getTextContent();
    if (content.items.map((it) => it.str).join("").trim().length > 50) return true;
  }
  return false;
}

async function renderPage(pdf, pageNumber) {
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale: SCALE });
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; // white background so the text stands out
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport }).promise;
  return canvas.toBuffer("image/png");
}

async function main() {
  fs.mkdirSync(OCR_DIR, { recursive: true });
  const files = fs
    .readdirSync(SOURCES_DIR)
    .filter((f) => f.toLowerCase().endsWith(".pdf"))
    .filter((f) => !filter || f.toLowerCase().includes(filter.toLowerCase()));

  const worker = await createWorker("eng");

  for (const file of files) {
    const outFile = path.join(OCR_DIR, file.replace(/\.pdf$/i, ".json"));
    if (fs.existsSync(outFile) && !onlyPage) {
      console.log(`${file}: already done, skipping`);
      continue;
    }
    const pdf = await openPdf(fs.readFileSync(path.join(SOURCES_DIR, file)));
    if (await hasTextLayer(pdf)) {
      console.log(`${file}: has real text, no OCR needed`);
      continue;
    }

    const pageNumbers = onlyPage ? [Number(onlyPage)] : [...Array(pdf.numPages).keys()].map((i) => i + 1);
    const pages = [];
    for (const n of pageNumbers) {
      const image = await renderPage(pdf, n);
      const { data: result } = await worker.recognize(image);
      const text = result.text.replace(/-\n(?=[a-z])/g, "").replace(/\s+/g, " ").trim(); // join hyphenated line breaks
      pages.push({ page: n, text, confidence: Math.round(result.confidence) });
      console.log(`${file}: page ${n}/${pdf.numPages} (confidence ${Math.round(result.confidence)}%)`);
      if (onlyPage) console.log(`\n${text.slice(0, 1500)}\n`);
    }
    if (!onlyPage) fs.writeFileSync(outFile, JSON.stringify({ file, pages }, null, 1));
  }

  await worker.terminate();
}

main();
