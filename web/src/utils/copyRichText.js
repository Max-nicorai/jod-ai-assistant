/**
 * Copy formatted content to the clipboard in one go, with two versions of it:
 * - text/html: headings, lists, bold and tables survive a paste into Word, Google Docs or an email;
 * - text/plain: for places that only take text (WhatsApp, a text box), with "•" and "1." for lists.
 * The paste target picks the version it understands.
 *
 * Works on https and localhost (the Clipboard API). On plain http (e.g. the app opened through a LAN
 * address) browsers hide that API, so it falls back to the older copy command. Throws when copying
 * isn't possible at all.
 */
export async function copyRichText({ html, text }) {
  const clipboard = window.isSecureContext ? navigator.clipboard : undefined;
  if (clipboard?.write && typeof ClipboardItem !== "undefined") {
    try {
      await clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([text], { type: "text/plain" }),
        }),
      ]);
      return;
    } catch {
      // refused (some browsers don't allow text/html here): try the old way, which keeps the formatting
    }
  }
  try {
    legacyCopy(html, text);
  } catch (err) {
    if (!clipboard?.writeText) throw err;
    await clipboard.writeText(text); // last resort: plain text only
  }
}

// The old way: run the browser's copy command and fill in what gets copied.
function legacyCopy(html, text) {
  const onCopy = (e) => {
    e.clipboardData.setData("text/html", html);
    e.clipboardData.setData("text/plain", text);
    e.preventDefault();
  };
  document.addEventListener("copy", onCopy);
  try {
    if (!document.execCommand("copy")) throw new Error("copy refused");
  } finally {
    document.removeEventListener("copy", onCopy);
  }
}

// Attributes worth keeping in copied HTML; everything else (classes, data-*, styles) is dropped.
const KEEP = new Set(["href", "start", "colspan", "rowspan"]);

/** A clean copy of `element`'s HTML: the same tags, without the page's classes and markers. */
export function cleanHtml(element) {
  const clone = element.cloneNode(true);
  for (const el of [clone, ...clone.querySelectorAll("*")]) {
    for (const { name } of [...el.attributes]) if (!KEEP.has(name)) el.removeAttribute(name);
  }
  return clone.innerHTML;
}

const squash = (s) => s.replace(/\s+/g, " ").trim();
const isList = (n) => n.nodeType === 1 && (n.tagName === "UL" || n.tagName === "OL");
// An element's own text, without the lists nested inside it.
const ownText = (el) =>
  squash(
    [...el.childNodes]
      .filter((n) => !isList(n))
      .map((n) => n.textContent)
      .join("")
  );

/** Readable plain text from rendered HTML: blank lines between blocks, "•" / "1." list items, tables as "a | b". */
export function toPlainText(element) {
  const blocks = [];
  walk(element, blocks, "");
  return blocks.join("\n\n").replace(/\n{3,}/g, "\n\n").trim();
}

function walk(node, blocks, indent) {
  for (const child of node.children) {
    const tag = child.tagName;
    if (tag === "UL" || tag === "OL") blocks.push(listLines(child, indent).join("\n"));
    else if (tag === "TABLE") {
      blocks.push([...child.querySelectorAll("tr")].map((tr) => [...tr.children].map((c) => squash(c.textContent)).join(" | ")).join("\n"));
    } else if (tag === "PRE") blocks.push(child.textContent.trimEnd());
    else if (tag === "HR") blocks.push("———");
    else if (/^(P|H[1-6]|BLOCKQUOTE)$/.test(tag)) blocks.push(indent + squash(child.textContent));
    else if (child.children.length) walk(child, blocks, indent); // a wrapper: look inside
    else if (squash(child.textContent)) blocks.push(indent + squash(child.textContent));
  }
}

function listLines(list, indent) {
  const ordered = list.tagName === "OL";
  let number = Number(list.getAttribute("start")) || 1;
  const lines = [];
  for (const li of list.children) {
    if (li.tagName !== "LI") continue;
    lines.push(`${indent}${ordered ? `${number++}.` : "•"} ${ownText(li)}`);
    for (const nested of [...li.children].filter(isList)) lines.push(...listLines(nested, `${indent}   `));
  }
  return lines;
}
