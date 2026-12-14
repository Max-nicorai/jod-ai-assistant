import { ExternalLink, FileText, Image as ImageIcon } from "lucide-react";
import { useId } from "react";
import { API_BASE_URL } from "@/config/env";
import { API_PATHS } from "@/constants/api";
import { formatSize } from "@/utils/formatSize";

// GET /api/files/:id sends the file only to the browser that uploaded it (the cookie travels with the link).
const fileUrl = (id) => `${API_BASE_URL}${API_PATHS.FILES}/${encodeURIComponent(id)}`;

/**
 * The files a teacher attached to a question (or a follow-up), shown under its bubble (right-aligned).
 * Each opens in a new tab (Word files download).
 */
export default function HistoryFiles({ files }) {
  const headingId = useId(); // unique: a page can show several of these (one per follow-up with files)
  if (!files?.length) return null;
  return (
    <section aria-labelledby={headingId} className="max-w-[85%]">
      <h2 id={headingId} className="sr-only">
        Your files
      </h2>
      <ul className="flex flex-wrap justify-end gap-2">
        {files.map((f) => {
          const Icon = f.kind === "image" ? ImageIcon : FileText;
          const meta = [f.pages && `${f.pages} pages`, f.size && formatSize(f.size)].filter(Boolean).join(" · ");
          return (
            <li key={f.id} className="max-w-full">
              <a
                href={fileUrl(f.id)}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 rounded-md border bg-card py-1.5 pr-2.5 pl-2.5 text-xs shadow-[0_1px_3px_rgba(0,0,0,0.06)] transition-colors hover:border-brand hover:bg-brand-soft"
              >
                <Icon className="size-4 shrink-0 text-brand" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block max-w-56 truncate font-medium text-[#1f2937]">{f.name}</span>
                  {meta && <span className="block text-muted-foreground">{meta}</span>}
                </span>
                <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
