import { ExternalLink } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/**
 * Read a PDF in a large window, with the browser's own PDF viewer (pages, zoom, search, print),
 * so the content can be checked before adding, removing, restoring or deleting the book.
 * `src` is the PDF's address: a book on the server, or a chosen file not uploaded yet.
 * `actions` (optional) are buttons shown under the PDF, e.g. "Add to library".
 */
export default function DocumentViewer({ open, onOpenChange, title, description, src, actions }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[90vh] w-[min(64rem,calc(100%-2rem))] max-w-none flex-col gap-3 p-4 sm:max-w-none sm:p-5">
        <DialogHeader className="pr-8">
          <DialogTitle className="font-sans text-base font-semibold break-words text-[#1f2937]">{title}</DialogTitle>
          <DialogDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {description && <span>{description}</span>}
            <a
              href={src}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-brand-strong underline-offset-2 hover:underline"
            >
              Open in a new tab <ExternalLink className="size-3.5" aria-hidden="true" />
            </a>
          </DialogDescription>
        </DialogHeader>

        {open && src && (
          <iframe
            src={src}
            title={`Contents of ${title}`}
            className="min-h-0 w-full flex-1 rounded-md border bg-[#f3f4f6]"
          />
        )}

        {actions && <div className="flex flex-wrap items-center justify-end gap-2">{actions}</div>}
      </DialogContent>
    </Dialog>
  );
}
