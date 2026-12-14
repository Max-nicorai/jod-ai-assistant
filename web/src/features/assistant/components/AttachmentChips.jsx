import { AlertCircle, FileText, Image as ImageIcon, Loader2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatSize } from "@/utils/formatSize";

const isImage = (name) => /\.(jpe?g|png|gif|webp)$/i.test(name);

/** The attached files under the question box: name, size, upload state, and a remove button. */
export default function AttachmentChips({ items, onRemove }) {
  if (items.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Attached files">
      {items.map((it) => {
        const Icon = it.status === "error" ? AlertCircle : isImage(it.name) ? ImageIcon : FileText;
        return (
          <li
            key={it.key}
            className={cn(
              "flex max-w-full items-center gap-2 rounded-md border bg-card py-1.5 pr-1.5 pl-2.5 text-xs shadow-[0_1px_3px_rgba(0,0,0,0.06)]",
              it.status === "error" && "border-destructive/40 bg-destructive/5"
            )}
          >
            {it.status === "uploading" ? (
              <Loader2 className="size-4 shrink-0 animate-spin text-brand" aria-hidden="true" />
            ) : (
              <Icon className={cn("size-4 shrink-0", it.status === "error" ? "text-destructive" : "text-brand")} aria-hidden="true" />
            )}
            <span className="min-w-0">
              <span className="block max-w-56 truncate font-medium text-[#1f2937]">{it.name}</span>
              <span className={cn("block", it.status === "error" ? "text-destructive" : "text-muted-foreground")}>
                {it.status === "uploading"
                  ? `Uploading ${formatSize(it.size)}…`
                  : it.status === "error"
                    ? it.error
                    : [it.pages && `${it.pages} pages`, formatSize(it.size)].filter(Boolean).join(" · ")}
              </span>
            </span>
            <button
              type="button"
              onClick={() => onRemove(it.key)}
              aria-label={`Remove ${it.name}`}
              className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
