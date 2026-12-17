import { MessagesSquare } from "lucide-react";
import SectionLoader from "@/components/loaders/SectionLoader";
import { Button } from "@/components/ui/button";
import { getApiErrorMessage } from "@/utils/getApiErrorMessage";
import DocumentRow from "../components/DocumentRow";
import DocumentStats from "../components/DocumentStats";
import DocumentUpload from "../components/DocumentUpload";
import RemovedDocumentRow from "../components/RemovedDocumentRow";
import { documentsApi, useGetDocumentsQuery } from "../documentsApi";
import { isBusy, plural } from "../format";

const POLL_BUSY_MS = 2000; // a book is being indexed: show its progress
const POLL_IDLE_MS = 15000; // otherwise check now and then, in case someone else changed the library

/**
 * Document management: the books the assistant searches. Add PDFs, watch them being indexed,
 * remove or restore them. Changes apply to new answers straight away, without restarting the server.
 */
export default function DocumentsPage() {
  // While any book is being indexed, ask the server for the list every 2 seconds to show progress.
  // Otherwise every 15 seconds, so changes made in another tab or by someone else show up too.
  const { data: cached } = documentsApi.endpoints.getDocuments.useQueryState(undefined);
  const busy = cached?.documents.some(isBusy) ?? false;
  const { data, isLoading, isError, error, refetch } = useGetDocumentsQuery(undefined, {
    pollingInterval: busy ? POLL_BUSY_MS : POLL_IDLE_MS,
  });

  if (isLoading) return <SectionLoader label="Loading the documents…" />;

  if (isError || !data) {
    return (
      <section role="alert" className="space-y-3 py-12 text-center">
        <p className="text-sm text-destructive">{getApiErrorMessage(error, "Couldn't load the documents.")}</p>
        <Button variant="outline" onClick={refetch}>Try again</Button>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl">Documents</h1>
        <p className="text-sm text-muted-foreground">
          The books the assistant searches when it answers. A new PDF is searchable as soon as it's indexed; a removed
          one is no longer used for new answers. No restart needed.
        </p>
      </header>

      <DocumentStats data={data} />

      <DocumentUpload limits={data.limits} />

      <section aria-labelledby="library-books" className="space-y-3">
        <h2 id="library-books" className="text-lg">
          In the library ({data.documents.length})
        </h2>
        {data.documents.length === 0 ? (
          <p className="rounded-lg border border-dashed bg-card py-10 text-center text-sm text-muted-foreground">
            No books yet. Add a PDF above.
          </p>
        ) : (
          <ul className="space-y-3">
            {data.documents.map((doc) => (
              <DocumentRow key={doc.file} doc={doc} />
            ))}
          </ul>
        )}

        {data.classUpdates.chunks > 0 && (
          <div className="flex items-start gap-3 rounded-lg border bg-card px-4 py-3">
            <MessagesSquare className="mt-0.5 size-5 shrink-0 text-brand" aria-hidden="true" />
            <p className="text-sm text-[#1f2937]">
              <span className="font-medium">JOD class updates</span>
              <span className="text-muted-foreground">
                {" "}
                · {plural(data.classUpdates.chunks, "excerpt")} from teachers' class notes, names removed. Updated with{" "}
                <code className="text-xs">npm run class-updates</code> and <code className="text-xs">npm run ingest</code>.
              </span>
            </p>
          </div>
        )}
      </section>

      {data.removed.length > 0 && (
        <section aria-labelledby="removed-books" className="space-y-3">
          <div className="space-y-1">
            <h2 id="removed-books" className="text-lg">
              Removed documents ({data.removed.length})
            </h2>
            <p className="text-sm text-muted-foreground">
              Not used for new answers. Answers already saved in the answer library still list them as sources.
            </p>
          </div>
          <ul className="space-y-2">
            {data.removed.map((doc) => (
              <RemovedDocumentRow key={doc.file} doc={doc} />
            ))}
          </ul>
        </section>
      )}

      <p className="text-xs text-muted-foreground">
        Anyone who is logged in can add, remove or delete these documents, for everyone.
      </p>
    </div>
  );
}
