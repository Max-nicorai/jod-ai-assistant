import { BookOpen, FileText, FileUp, Loader2, Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatSize } from "@/utils/formatSize";
import { getApiErrorMessage } from "@/utils/getApiErrorMessage";
import { useAddDocumentMutation } from "../documentsApi";
import DocumentViewer from "./DocumentViewer";

let nextKey = 0;

/**
 * Add PDFs to the library in two steps: drop or choose them, then check them (each can be read
 * right here, before it's uploaded) and add them. The server checks each one again and reads it in
 * the background (the list below shows its progress).
 */
export default function DocumentUpload({ limits }) {
  const inputRef = useRef(null);
  const [addDocument] = useAddDocumentMutation();
  const [chosen, setChosen] = useState([]); // [{ key, file, url }]: picked, not uploaded yet
  const [uploading, setUploading] = useState([]); // keys being sent right now
  const [reading, setReading] = useState(null); // the chosen file open in the viewer
  const [dragging, setDragging] = useState(false);

  // Each chosen file gets a local address (blob:) so it can be read before uploading. Free them when done.
  const urls = useRef(new Set());
  useEffect(() => () => urls.current.forEach((url) => URL.revokeObjectURL(url)), []);
  const forget = (item) => {
    URL.revokeObjectURL(item.url);
    urls.current.delete(item.url);
    setChosen((prev) => prev.filter((c) => c.key !== item.key));
  };

  function choose(fileList) {
    const picked = [];
    for (const file of Array.from(fileList || [])) {
      // Checked here first for a quick answer; the server checks everything again.
      if (!file.name.toLowerCase().endsWith(".pdf")) {
        toast.error(`${file.name}: only PDF files can be added.`);
        continue;
      }
      if (file.size > limits.maxMb * 1024 * 1024) {
        toast.error(`${file.name}: documents must be under ${limits.maxMb} MB.`);
        continue;
      }
      if (chosen.some((c) => c.file.name === file.name && c.file.size === file.size)) continue; // chosen twice
      const url = URL.createObjectURL(file);
      urls.current.add(url);
      picked.push({ key: ++nextKey, file, url });
    }
    if (picked.length) setChosen((prev) => [...prev, ...picked]);
  }

  async function add(items) {
    for (const item of items) {
      setUploading((prev) => [...prev, item.key]);
      try {
        const added = await addDocument(item.file).unwrap();
        toast.success(`Added "${added.title}". It's being read now and will be searchable in a moment.`);
        forget(item);
      } catch (err) {
        toast.error(`${item.file.name}: ${getApiErrorMessage(err, "Couldn't add it.")}`); // stays in the list
      } finally {
        setUploading((prev) => prev.filter((k) => k !== item.key));
      }
    }
  }

  function onDrop(e) {
    e.preventDefault();
    setDragging(false);
    choose(e.dataTransfer.files);
  }

  const busy = uploading.length > 0;
  const isUploading = (item) => uploading.includes(item.key);

  return (
    <section aria-label="Add documents" className="space-y-3">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cn(
          "flex flex-col items-center gap-3 rounded-lg border-2 border-dashed bg-card px-4 py-8 text-center transition-colors",
          dragging && "border-brand bg-brand-soft"
        )}
      >
        <FileUp className="size-8 text-brand" aria-hidden="true" />
        <div className="space-y-1">
          <p className="text-sm font-medium text-[#1f2937]">Drop PDFs here to add them to the library</p>
          <p className="text-xs text-muted-foreground">
            You can read each one before adding it. Up to {limits.maxMb} MB and {limits.maxPages} pages each. Scanned
            books work too: their pages are read with OCR, which takes about 10 seconds a page.
          </p>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept=".pdf,application/pdf"
          multiple
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            choose(e.target.files);
            e.target.value = ""; // so the same file can be chosen again
          }}
        />
        <Button type="button" onClick={() => inputRef.current?.click()}>
          <FileUp aria-hidden="true" /> Choose PDFs
        </Button>
      </div>

      {chosen.length > 0 && (
        <div className="space-y-2 rounded-lg bg-card p-4 shadow-[0_2px_6px_rgba(0,0,0,0.1)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-sans text-sm font-semibold text-[#1f2937]">
              Check before adding ({chosen.length})
            </h2>
            {chosen.length > 1 && (
              <Button size="sm" onClick={() => add(chosen)} disabled={busy}>
                {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Plus aria-hidden="true" />}
                Add all to library
              </Button>
            )}
          </div>
          <ul className="divide-y">
            {chosen.map((item) => (
              <li key={item.key} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <FileText className="size-4 shrink-0 text-brand" aria-hidden="true" />
                  <span className="truncate text-sm text-[#1f2937]" title={item.file.name}>
                    {item.file.name}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">{formatSize(item.file.size)}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" size="sm" onClick={() => setReading(item)}>
                    <BookOpen aria-hidden="true" /> Read
                  </Button>
                  <Button size="sm" onClick={() => add([item])} disabled={busy}>
                    {isUploading(item) ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Plus aria-hidden="true" />}
                    {isUploading(item) ? "Adding…" : "Add"}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => forget(item)}
                    disabled={isUploading(item)}
                    aria-label={`Don't add ${item.file.name}`}
                  >
                    <X aria-hidden="true" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <DocumentViewer
        open={Boolean(reading)}
        onOpenChange={(open) => !open && setReading(null)}
        title={reading?.file.name ?? ""}
        description={reading ? `Not added yet · ${formatSize(reading.file.size)}` : null}
        src={reading?.url}
        actions={
          reading && (
            <>
              <Button variant="outline" onClick={() => { forget(reading); setReading(null); }}>
                Don't add it
              </Button>
              <Button onClick={() => { add([reading]); setReading(null); }} disabled={busy}>
                <Plus aria-hidden="true" /> Add to library
              </Button>
            </>
          )
        }
      />
    </section>
  );
}
