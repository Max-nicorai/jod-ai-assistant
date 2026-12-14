import { FileDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { API_BASE_URL } from "@/config/env";
import { API_PATHS } from "@/constants/api";

// GET /api/history/:id/answers/:answerId/pdf sends the answer as a PDF, only to the browser that
// asked it (the cookie travels with the link, as for attached files). The server builds the PDF from
// the saved answer, so it includes any part the teacher changed.
const pdfUrl = (threadId, answerId) =>
  `${API_BASE_URL}${API_PATHS.HISTORY}/${encodeURIComponent(threadId)}/answers/${encodeURIComponent(answerId)}/pdf`;

/**
 * "Download PDF" for one saved answer: a printable copy in the Joy of Drama look (question, class
 * details, the answer and its sources). Shared because the Ask page and the history both show it.
 */
export default function DownloadPdfButton({ threadId, answerId, className = "" }) {
  if (!threadId || !answerId) return null; // not saved (yet): nothing to download
  return (
    <Button variant="ghost" size="sm" asChild className={`text-[#4b5563] ${className}`}>
      <a href={pdfUrl(threadId, answerId)} download aria-label="Download this answer as a PDF">
        <FileDown aria-hidden="true" /> Download PDF
      </a>
    </Button>
  );
}
