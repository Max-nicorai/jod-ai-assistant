import { BookOpen, RotateCcw, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { formatSize } from "@/utils/formatSize";
import { getApiErrorMessage } from "@/utils/getApiErrorMessage";
import { documentFileUrl, useDeleteRemovedDocumentMutation, useRestoreDocumentMutation } from "../documentsApi";
import { formatDate } from "../format";
import ConfirmDialog from "./ConfirmDialog";
import DocumentViewer from "./DocumentViewer";

/** A book taken out of the library: read it, put it back, or delete the file for good. */
export default function RemovedDocumentRow({ doc }) {
  const [restoreDocument, { isLoading: isRestoring }] = useRestoreDocumentMutation();
  const [deleteRemoved, { isLoading: isDeleting }] = useDeleteRemovedDocumentMutation();
  const [confirming, setConfirming] = useState(false);
  const [reading, setReading] = useState(false);

  async function restore() {
    try {
      await restoreDocument(doc.file).unwrap();
      toast.success(`Restoring "${doc.title}". It will be searchable again in a moment.`);
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Couldn't restore it."));
    }
  }

  async function deleteForGood() {
    try {
      await deleteRemoved(doc.file).unwrap();
      setConfirming(false);
      toast.success(`Deleted "${doc.title}".`);
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Couldn't delete it."));
    }
  }

  function readFirst() {
    setConfirming(false);
    setReading(true);
  }

  const meta = [formatSize(doc.size), doc.removedAt && `Removed ${formatDate(doc.removedAt)}`].filter(Boolean);

  return (
    <li className="flex flex-col gap-2 rounded-lg border bg-card px-4 py-3 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium break-words text-[#1f2937]">{doc.title}</p>
        <p className="text-xs text-muted-foreground">{meta.join(" · ")}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" size="sm" onClick={() => setReading(true)}>
          <BookOpen aria-hidden="true" /> Read
        </Button>
        <Button variant="outline" size="sm" onClick={restore} disabled={isRestoring}>
          <RotateCcw aria-hidden="true" /> Restore
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setConfirming(true)} aria-label={`Delete ${doc.title} for good`}>
          <Trash2 aria-hidden="true" />
        </Button>
      </div>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Delete "${doc.title}" for good?`}
        description="The file is deleted from the server and can't be restored. This can't be undone."
        confirmLabel="Delete for good"
        busyLabel="Deleting…"
        busy={isDeleting}
        onConfirm={deleteForGood}
        onRead={readFirst}
      />

      <DocumentViewer
        open={reading}
        onOpenChange={setReading}
        title={doc.title}
        description={meta.join(" · ")}
        src={documentFileUrl(doc.file, { removed: true })}
      />
    </li>
  );
}
