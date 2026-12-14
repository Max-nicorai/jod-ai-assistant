// "Download PDF": the answer is turned into a real PDF whose text can be read back.

import { test } from "node:test";
import assert from "node:assert/strict";
import { answerPdf, pdfFileName } from "../src/pdf.js";
import { openPdf } from "../src/knowledge.js";

async function textOf(bytes) {
  const pdf = await openPdf(new Uint8Array(bytes));
  let text = "";
  const fonts = new Set();
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    for (const it of content.items) if (it.str === "?") fonts.add(content.styles[it.fontName]?.fontFamily);
    // Every "?" is its own piece of text (drawn in Helvetica, see pdf.js write): no space before it.
    text += content.items.map((it) => it.str).join(" ").replace(/ \?/g, "?") + "\n";
  }
  return { text, pages: pdf.numPages, questionMarkFonts: fonts };
}

const ANSWER = `## Freeze & Mime warm-up

Gather in a circle and play **IN AND OUT** [S1].

1. Walk around the room.
2. Clap to *freeze*.
   - Hold the pose ✓

| Step | Time |
|---|---|
| Mime a snack | 4 min |

**JOD approach:** Creative Drama 🎭`;

test("an answer becomes a PDF with the question, details, answer and sources", async () => {
  const bytes = await answerPdf({
    question: "A 10-minute warm-up for 8-year-olds",
    details: ["Seekers", "20 students"],
    files: ["class-notes.txt"],
    answer: ANSWER,
    sources: [{ ref: "S1", source: "JOD class update · Seekers-1", page: 3 }],
  });
  assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
  const { text, pages } = await textOf(bytes);
  assert.equal(pages, 1);
  for (const part of [
    "A 10-minute warm-up for 8-year-olds",
    "20 students",
    "class-notes.txt",
    "Freeze & Mime warm-up",
    "IN AND OUT",
    "Walk around the room.",
    "Hold the pose",
    "Mime a snack",
    "JOD class update",
    "Page 1 of 1",
  ]) {
    assert.ok(text.includes(part), `the PDF should contain "${part}"`);
  }
  assert.ok(!text.includes("**") && !text.includes("## "), "Markdown marks are formatting, not text");
});

test("a follow-up answer shows both questions, and long answers get more pages", async () => {
  const bytes = await answerPdf({
    question: "Voice lesson",
    followUp: "What is hot-seating?",
    answer: "A paragraph about hot-seating.\n\n".repeat(120),
  });
  const { text, pages, questionMarkFonts } = await textOf(bytes);
  assert.ok(text.includes("Voice lesson") && text.includes("What is hot-seating?"));
  assert.ok(questionMarkFonts.size > 0, "the question mark is drawn as its own piece of text");
  assert.ok(pages > 1);
  assert.ok(text.includes(`Page ${pages} of ${pages}`));
});

test("the download gets a safe file name", () => {
  assert.equal(pdfFileName("A 10-minute warm-up: for 8/year olds?"), "JOD - A 10-minute warm-up for 8 year olds.pdf");
  assert.equal(pdfFileName(""), "JOD - answer.pdf");
  assert.ok(pdfFileName("x".repeat(300)).length < 100);
});
