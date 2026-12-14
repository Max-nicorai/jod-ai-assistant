import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cleanHtml, copyRichText, toPlainText } from "@/utils/copyRichText";

const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const sourceLine = (s) => `${s.ref} ${s.source}${s.page ? `, p.${s.page}` : ""}`;

/**
 * "Copy": one click copies the answer as it's shown, with its formatting (headings, lists, bold,
 * tables) for Word / Google Docs, and as tidy plain text for WhatsApp or a text box, plus its sources.
 * `contentRef` points at the element the answer's Markdown is rendered in (it reads the `.prose-answer`
 * inside it, so the copy is exactly what the teacher sees, including parts they changed).
 * Shared because the Ask page and the history both show it.
 */
export default function CopyAnswerButton({ contentRef, sources = [], className = "" }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy() {
    const root = contentRef.current;
    const body = root?.querySelector(".prose-answer") ?? root;
    if (!body) return;
    let html = cleanHtml(body);
    let text = toPlainText(body);
    if (sources.length) {
      html += `<p><strong>Sources</strong></p><ul>${sources.map((s) => `<li>${escape(sourceLine(s))}</li>`).join("")}</ul>`;
      text += `\n\nSources\n${sources.map(sourceLine).join("\n")}`;
    }
    try {
      await copyRichText({ html, text });
      setCopied(true);
    } catch {
      toast.error("Couldn't copy. Please select the text and press Ctrl+C.");
    }
  }

  return (
    <Button variant="ghost" size="sm" onClick={copy} className={`text-[#4b5563] ${className}`} aria-label="Copy this answer">
      {copied ? <Check className="text-brand" aria-hidden="true" /> : <Copy aria-hidden="true" />}
      <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
    </Button>
  );
}
