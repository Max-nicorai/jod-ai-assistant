// EXPORT AN ANSWER AS A PDF ("Download PDF" on the Ask page and in the history).
//
// Builds a printable A4 document in the Joy of Drama look: the round logo, the JOD fonts and pink,
// the teacher's question with its class details, the answer, and its sources. The answer is Markdown
// (as Claude wrote it); it's turned into PDF text here: headings, paragraphs, bold and italics, lists
// (also nested), quotes, tables and lines. The text stays real text, so it can be searched and copied.
//
// pdfkit writes the PDF; marked splits the Markdown into blocks and inline pieces. No browser needed.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import PDFDocument from "pdfkit";
import { lexer } from "marked";

// The same fonts and logo as the web app (web/public). The server runs from server/.
const PUBLIC_DIR = fileURLToPath(new URL("../../web/public", import.meta.url));
const FONT_FILES = {
  body: "fonts/FuturaBT-Book.ttf",
  bold: "fonts/FuturaBT-Medium.ttf",
  heading: "fonts/TheBoldFont-Bold.ttf",
};
// Used if a font file is missing (e.g. the web folder isn't deployed next to the server).
const FALLBACK = { body: "Helvetica", bold: "Helvetica-Bold", heading: "Helvetica-Bold", mono: "Courier" };

// Joy of Drama colours (web/src/index.css).
const COLOR = { pink: "#db2777", heading: "#111827", text: "#333333", muted: "#6b7280", border: "#e5e7eb", soft: "#ffe6f2" };

const MARGIN = 56;
const BODY_SIZE = 11;
const LINE_GAP = 3;
const LIST_INDENT = 16;

// Stand-ins for symbols a font has no letter for (anything else it can't show is left out).
const REPLACE = { "→": "->", "←": "<-", "⇒": "=>", "★": "*", "☆": "*", "•": "-", " ": " " };

/**
 * Make the PDF for one answer. Resolves with the file's bytes.
 * @param {object} a
 *   question   the conversation's first question
 *   followUp   the follow-up question this answer replies to (if it does)
 *   details    class detail lines, e.g. ["Class size: 25 students"]
 *   files      names of the files attached to that question
 *   answer     the answer (Markdown)
 *   sources    [{ ref, source, page }]
 *   date       when it was answered (Date or ISO string)
 */
export function answerPdf({ question, followUp, details = [], files = [], answer, sources = [], date = new Date() }) {
  const doc = new PDFDocument({
    size: "A4",
    margins: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN },
    bufferPages: true, // to write "Page 1 of 3" on every page at the end
    info: { Title: followUp || question, Author: "Joy of Drama AI Teaching Assistant", Creator: "JOD AI Teaching Assistant" },
  });
  const fonts = registerFonts(doc);
  const pdf = new Pdf(doc, fonts);

  const chunks = [];
  doc.on("data", (c) => chunks.push(c));
  const done = new Promise((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  pdf.header(date);
  pdf.questionBlock({ question, followUp, details, files });
  pdf.markdown(answer || "");
  pdf.sources(sources);
  pdf.footers();
  doc.end();
  return done;
}

/** A safe file name for the download, e.g. "JOD - A 10-minute warm-up for 8-year-olds.pdf". */
export function pdfFileName(text) {
  const words = String(text || "answer")
    .replace(/[^\p{L}\p{N} \-–,.']+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80)
    .replace(/[ .,-]+$/, "");
  return `JOD - ${words || "answer"}.pdf`;
}

function registerFonts(doc) {
  const fonts = { ...FALLBACK };
  for (const [name, file] of Object.entries(FONT_FILES)) {
    const full = path.join(PUBLIC_DIR, file);
    if (fs.existsSync(full)) {
      doc.registerFont(`jod-${name}`, full);
      fonts[name] = `jod-${name}`;
    }
  }
  return fonts;
}

// Inline Markdown pieces (bold, italics, code, links…) → flat runs of text with a style.
function runsOf(tokens = [], style = {}) {
  const runs = [];
  for (const t of tokens) {
    switch (t.type) {
      case "strong":
        runs.push(...runsOf(t.tokens, { ...style, bold: true }));
        break;
      case "em":
        runs.push(...runsOf(t.tokens, { ...style, italic: true }));
        break;
      case "del":
        runs.push(...runsOf(t.tokens, { ...style, strike: true }));
        break;
      case "codespan":
        runs.push({ ...style, code: true, text: t.text });
        break;
      case "link":
        runs.push(...runsOf(t.tokens, { ...style, link: t.href }));
        break;
      case "br":
        runs.push({ ...style, text: "\n" });
        break;
      case "html":
        break; // raw tags (rare) are left out
      case "text":
        if (t.tokens?.length) runs.push(...runsOf(t.tokens, style));
        else runs.push({ ...style, text: t.text });
        break;
      default:
        if (t.tokens?.length) runs.push(...runsOf(t.tokens, style));
        else if (typeof t.text === "string") runs.push({ ...style, text: t.text });
    }
  }
  return runs;
}

class Pdf {
  constructor(doc, fonts) {
    this.doc = doc;
    this.fonts = fonts;
    this.left = MARGIN;
    this.width = doc.page.width - MARGIN * 2;
  }

  // Text the current font can show: a symbol it has no letter for gets a stand-in or is left out
  // (e.g. ✓ or an emoji), so the PDF never shows empty boxes.
  clean(text) {
    const font = this.doc._font?.font; // fontkit font, for embedded TTF fonts
    if (!font?.hasGlyphForCodePoint) return String(text); // built-in PDF fonts: nothing to check
    let out = "";
    for (const ch of String(text)) {
      if (ch === "\n" || ch === "\t" || font.hasGlyphForCodePoint(ch.codePointAt(0))) out += ch;
      else if (REPLACE[ch]) out += REPLACE[ch];
    }
    return out.replace(/ {2,}/g, " ");
  }

  ensureSpace(height) {
    const bottom = this.doc.page.height - this.doc.page.margins.bottom;
    if (this.doc.y + height > bottom) this.doc.addPage();
  }

  // One block of inline runs (a paragraph, a list item, a table cell, a heading…), wrapped at `width`.
  // `font`: one font for the whole block (headings); otherwise body or bold per run.
  // Every "?" is drawn in Helvetica: the JOD fonts' question mark has an unusual hooked shape (as in
  // the web app, where index.css leaves "?" out of the JOD fonts).
  write(runs, { x = this.left, width = this.width, size = BODY_SIZE, color = COLOR.text, bold = false, y, font: blockFont, lineGap = LINE_GAP } = {}) {
    const doc = this.doc;
    const pieces = runs
      .filter((r) => r.text)
      .flatMap((r) => (r.code ? [r] : r.text.split(/(\?)/).filter(Boolean).map((text) => ({ ...r, text, qmark: text === "?" }))));
    if (pieces.length === 0) return;
    pieces.forEach((r, i) => {
      const jodFont = blockFont ?? (r.bold || bold ? this.fonts.bold : this.fonts.body);
      const font = r.code ? FALLBACK.mono : r.qmark ? (jodFont === this.fonts.body ? FALLBACK.body : FALLBACK.bold) : jodFont;
      doc.font(font).fontSize(r.code ? size - 1 : size);
      doc.fillColor(r.link ? COLOR.pink : r.italic ? COLOR.muted : color);
      const text = this.clean(r.text);
      const options = {
        continued: i < pieces.length - 1,
        lineGap,
        link: r.link || null,
        underline: Boolean(r.link),
        strike: Boolean(r.strike),
      };
      if (i === 0) doc.text(text, x, y ?? doc.y, { ...options, width });
      else doc.text(text, options);
    });
  }

  header(date) {
    const doc = this.doc;
    const logo = path.join(PUBLIC_DIR, "jod_logo.png");
    const top = doc.y;
    let textX = this.left;
    if (fs.existsSync(logo)) {
      doc.image(logo, this.left, top, { width: 34, height: 34 });
      textX += 44;
    }
    doc.font(this.fonts.heading).fontSize(14).fillColor(COLOR.pink).text("Joy of Drama", textX, top + 2, { lineBreak: false });
    doc.font(this.fonts.body).fontSize(9).fillColor(COLOR.muted).text("AI Teaching Assistant", textX, top + 20, { lineBreak: false });
    const when = new Date(date).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
    doc.text(when, this.left, top + 20, { width: this.width, align: "right" });
    doc.moveTo(this.left, top + 44).lineTo(this.left + this.width, top + 44).lineWidth(1).strokeColor(COLOR.border).stroke();
    doc.x = this.left;
    doc.y = top + 58;
  }

  label(text) {
    this.doc.font(this.fonts.bold).fontSize(8).fillColor(COLOR.pink).text(text.toUpperCase(), this.left, this.doc.y, {
      width: this.width,
      characterSpacing: 0.8,
    });
    this.doc.moveDown(0.2);
  }

  questionBlock({ question, followUp, details, files }) {
    const doc = this.doc;
    this.label(followUp ? "Conversation" : "Question");
    this.write([{ text: question }], { size: followUp ? 11 : 14, bold: !followUp, color: COLOR.heading });
    if (followUp) {
      doc.moveDown(0.4);
      this.label("Follow-up question");
      this.write([{ text: followUp }], { size: 14, bold: true, color: COLOR.heading });
    }
    const small = [...details, files.length ? `Files: ${files.join(", ")}` : ""].filter(Boolean);
    if (small.length) {
      doc.moveDown(0.3);
      this.write([{ text: small.join("  ·  ") }], { size: 9, color: COLOR.muted });
    }
    doc.moveDown(0.8);
    doc.moveTo(this.left, doc.y).lineTo(this.left + this.width, doc.y).lineWidth(1).strokeColor(COLOR.border).stroke();
    doc.moveDown(1);
  }

  markdown(text) {
    this.blocks(lexer(text), this.left, this.width);
  }

  blocks(tokens, x, width) {
    for (const t of tokens) this.block(t, x, width);
  }

  block(t, x, width) {
    const doc = this.doc;
    switch (t.type) {
      case "heading": {
        const size = t.depth === 1 ? 18 : t.depth === 2 ? 15 : 12.5;
        this.ensureSpace(size * 3);
        doc.moveDown(0.4);
        const font = t.depth <= 2 ? this.fonts.heading : this.fonts.bold;
        const text = runsOf(t.tokens).map((r) => r.text).join("");
        this.write([{ text }], { x, width, size, color: COLOR.heading, font, lineGap: 2 });
        doc.moveDown(0.35);
        break;
      }
      case "paragraph":
      case "text":
        this.write(runsOf(t.tokens?.length ? t.tokens : [{ type: "text", text: t.text }]), { x, width });
        doc.moveDown(0.55);
        break;
      case "list":
        this.list(t, x, width);
        doc.moveDown(0.3);
        break;
      case "blockquote": {
        const top = doc.y;
        this.blocks(t.tokens, x + 12, width - 12);
        doc.moveTo(x + 2, top).lineTo(x + 2, doc.y - 6).lineWidth(2.5).strokeColor(COLOR.pink).stroke();
        break;
      }
      case "code":
        doc.font(FALLBACK.mono).fontSize(9.5).fillColor(COLOR.text).text(t.text, x + 8, doc.y, { width: width - 16, lineGap: 2 });
        doc.moveDown(0.6);
        break;
      case "table":
        this.table(t, x, width);
        break;
      case "hr":
        doc.moveDown(0.3);
        doc.moveTo(x, doc.y).lineTo(x + width, doc.y).lineWidth(1).strokeColor(COLOR.border).stroke();
        doc.moveDown(0.8);
        break;
      case "space":
      case "html":
        break;
      default:
        if (t.tokens?.length) this.write(runsOf(t.tokens), { x, width });
    }
  }

  list(t, x, width) {
    const doc = this.doc;
    const start = Number(t.start) || 1;
    t.items.forEach((item, i) => {
      this.ensureSpace(BODY_SIZE * 2);
      doc.font(this.fonts.bold).fontSize(BODY_SIZE).fillColor(t.ordered ? COLOR.heading : COLOR.pink);
      const marker = t.ordered ? `${start + i}.` : this.clean("•");
      const y = doc.y;
      doc.text(marker, x, y, { width: LIST_INDENT, lineGap: LINE_GAP });
      doc.y = y;
      const inner = x + LIST_INDENT + (t.ordered ? 4 : 0);
      const innerWidth = width - (inner - x);
      let first = true;
      for (const part of item.tokens) {
        if (part.type === "text" || part.type === "paragraph") {
          this.write(runsOf(part.tokens?.length ? part.tokens : [{ type: "text", text: part.text }]), {
            x: inner,
            width: innerWidth,
            y: first ? y : undefined,
          });
          if (part.type === "paragraph") doc.moveDown(0.3);
        } else if (part.type !== "space") {
          if (first) doc.y = y; // e.g. a list item that starts with a nested list
          this.block(part, inner, innerWidth);
        }
        first = false;
      }
      doc.moveDown(0.25);
    });
  }

  table(t, x, width) {
    const doc = this.doc;
    const cols = t.header.length;
    const colWidth = width / cols;
    const pad = 5;
    const cellHeight = (cell, bold) => {
      doc.font(bold ? this.fonts.bold : this.fonts.body).fontSize(9.5);
      const text = this.clean(runsOf(cell.tokens).map((r) => r.text).join(""));
      return doc.heightOfString(text || " ", { width: colWidth - pad * 2, lineGap: 2 }) + pad * 2;
    };
    const row = (cells, header) => {
      const height = Math.max(...cells.map((c) => cellHeight(c, header)));
      this.ensureSpace(height);
      const top = doc.y;
      if (header) doc.rect(x, top, width, height).fillColor(COLOR.soft).fill();
      cells.forEach((cell, i) => {
        const cx = x + i * colWidth;
        doc.rect(cx, top, colWidth, height).lineWidth(0.75).strokeColor(COLOR.border).stroke();
        this.write(runsOf(cell.tokens), { x: cx + pad, y: top + pad, width: colWidth - pad * 2, size: 9.5, bold: header });
      });
      doc.x = x;
      doc.y = top + height;
    };
    doc.moveDown(0.2);
    row(t.header, true);
    for (const cells of t.rows) row(cells, false);
    doc.moveDown(0.8);
  }

  sources(sources) {
    if (!sources.length) return;
    const doc = this.doc;
    this.ensureSpace(60);
    doc.moveDown(0.6);
    doc.moveTo(this.left, doc.y).lineTo(this.left + this.width, doc.y).lineWidth(1).strokeColor(COLOR.border).stroke();
    doc.moveDown(0.8);
    this.label("Sources");
    for (const s of sources) {
      this.write([{ text: `${s.ref}  `, bold: true }, { text: `${s.source}${s.page ? `, p.${s.page}` : ""}` }], {
        size: 9,
        color: COLOR.muted,
      });
      doc.moveDown(0.15);
    }
  }

  // "Page 1 of 3" and the app's name at the bottom of every page.
  footers() {
    const doc = this.doc;
    const { start, count } = doc.bufferedPageRange();
    for (let i = start; i < start + count; i++) {
      doc.switchToPage(i);
      const bottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0; // writing inside the bottom margin mustn't start a new page
      const y = doc.page.height - MARGIN + 18;
      doc.font(this.fonts.body).fontSize(8).fillColor(COLOR.muted);
      doc.text("Joy of Drama AI Teaching Assistant", this.left, y, { width: this.width, lineBreak: false });
      doc.text(`Page ${i - start + 1} of ${count}`, this.left, y, { width: this.width, align: "right", lineBreak: false });
      doc.page.margins.bottom = bottom;
    }
  }
}
