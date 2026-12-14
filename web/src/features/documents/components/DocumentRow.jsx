import { BookOpen, FileText, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatSize } from "@/utils/formatSize";
import { getApiErrorMessage } from "@/utils/getApiErrorMessage";
import { documentFileUrl, useReindexDocumentMutation, useRemoveDocumentMutation } from "../documentsApi";
import { formatDate, plural } from "../format";
import ConfirmDialog from "./ConfirmDialog";
import DocumentViewer from "./DocumentViewer";

const STATUS = {
  ready: { label: "Ready", className: "bg-[#e7f6ec] text-[#1e7b3d]" },
  queued: { label: "Waiting", className: "bg-muted text-muted-foreground" },
  processing: { label: "Indexing", className: "bg-brand-soft text-brand-strong" },
  failed: { label: "Failed", className: "bg-destructive/10 text-destructive" },
  "not-indexed": { label: "Not indexed", className: "bg-[#fff4e0] text-[#9a5b00]" },
};

function Progress({ progress }) {
  const { done, total, ocrPages } = progress;
  const percent = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className="space-y-1">
      <div
        role="progressbar"
        aria-label="Indexing progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-2 overflow-hidden rounded-full bg-[#ececec]"
      >
        <div className="h-full rounded-full bg-brand transition-[width]" style={{ width: `${percent}%` }} />
      </div>
      <p className="text-xs text-muted-foreground">
        Page {done} of {total || "?"}
        {ocrPages > 0 && ` · ${plural(ocrPages, "scanned page")} read with OCR`}
      </p>
    </div>
  );
}

/** One book in the library: what it is, whether it's searchable, and Read / Remove / Index again. */
export default function DocumentRow({ doc }) {
  const [removeDocument, { isLoading: isRemoving }] = useRemoveDocumentMutation();
  const [reindexDocument, { isLoading: isReindexing }] = useReindexDocumentMutation();
  const [confirming, setConfirming] = useState(false);
  const [reading, setReading] = useState(false);
  const status = STATUS[doc.status] || STATUS.ready;

  async function remove() {
    try {
      const result = await removeDocument(doc.file).unwrap();
      setConfirming(false);
      toast.success(`Removed "${doc.title}" (${plural(result.removedChunks, "excerpt")}). You can restore it below.`);
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Couldn't remove it."));
    }
  }

  function readFirst() {
    setConfirming(false);
    setReading(true);
  }

  async function reindex() {
    try {
      await reindexDocument(doc.file).unwrap();
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Couldn't start indexing."));
    }
  }

  const meta = [
    doc.pages != null && plural(doc.pages, "page"),
    doc.status === "ready" && plural(doc.chunks, "excerpt"),
    formatSize(doc.size),
    doc.addedAt ? `Added ${formatDate(doc.addedAt)}` : "Original library",
  ].filter(Boolean);

  return (
    <li className="space-y-3 rounded-lg bg-card p-4 shadow-[0_2px_6px_rgba(0,0,0,0.1)]">
      <div className="flex items-start gap-3">
        <FileText className="mt-0.5 size-5 shrink-0 text-brand" aria-hidden="true" />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-sans text-sm font-semibold break-words text-[#1f2937]">{doc.title}</h3>
            <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", status.className)}>
              {doc.status === "processing" && <Loader2 className="size-3 shrink-0 animate-spin" aria-hidden="true" />}
              {status.label}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">{meta.join(" · ")}</p>
          {doc.status === "ready" && doc.chunks === 0 && (
            <p className="text-xs text-[#9a5b00]">No text was found in this PDF, so it can't be searched.</p>
          )}
          {doc.status === "not-indexed" && (
            <p className="text-xs text-[#9a5b00]">This PDF isn't searchable yet. Index it to add it to the search.</p>
          )}
          {doc.error && <p className="text-xs text-destructive">{doc.error}</p>}
        </div>
      </div>

      {doc.status === "processing" && doc.progress && <Progress progress={doc.progress} />}

      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button variant="outline" size="sm" onClick={() => setReading(true)}>
          <BookOpen aria-hidden="true" /> Read
        </Button>
        {(doc.status === "failed" || doc.status === "not-indexed") && (
          <Button variant="outline" size="sm" onClick={reindex} disabled={isReindexing}>
            <RefreshCw aria-hidden="true" /> {doc.status === "failed" ? "Try again" : "Index it"}
          </Button>
        )}
        {doc.status === "ready" && (
          <Button variant="ghost" size="sm" onClick={reindex} disabled={isReindexing}>
            <RefreshCw aria-hidden="true" /> Index again
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={() => setConfirming(true)}>
          <Trash2 aria-hidden="true" /> Remove
        </Button>
      </div>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Remove "${doc.title}"?`}
        description="The assistant will stop using this book in new answers. You can restore it later from Removed documents."
        confirmLabel="Remove"
        busyLabel="Removing…"
        busy={isRemoving}
        onConfirm={remove}
        onRead={readFirst}
      />

      <DocumentViewer
        open={reading}
        onOpenChange={setReading}
        title={doc.title}
        description={meta.join(" · ")}
        src={documentFileUrl(doc.file)}
      />
    </li>
  );
}
