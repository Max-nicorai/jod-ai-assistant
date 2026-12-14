import { useCallback, useState } from "react";
import { getApiErrorMessage } from "@/utils/getApiErrorMessage";
import { useDeleteFileMutation, useUploadFileMutation } from "../assistantApi";
import { ATTACH } from "../constants";

const extOf = (name) => (name.match(/\.[^.]+$/)?.[0] || "").toLowerCase();

/**
 * Keeps track of the files a teacher attaches to their next question.
 * Each file is uploaded as soon as it's chosen, so asking is instant afterwards.
 *
 * items: [{ key, name, size, status: "uploading" | "ready" | "error", id?, kind?, error? }]
 */
export function useAttachments() {
  const [items, setItems] = useState([]);
  const [uploadFile] = useUploadFileMutation();
  const [deleteFile] = useDeleteFileMutation();

  const update = (key, patch) => setItems((prev) => prev.map((it) => (it.key === key ? { ...it, ...patch } : it)));

  const add = useCallback(
    (fileList) => {
      const files = Array.from(fileList || []);
      let room = ATTACH.maxFiles - items.filter((it) => it.status !== "error").length;
      const added = files.map((file) => {
        const base = { key: crypto.randomUUID(), name: file.name, size: file.size };
        // Check on the browser side first (the server checks again: never trust only the browser).
        if (room <= 0) return { ...base, status: "error", error: `Up to ${ATTACH.maxFiles} files per question.` };
        const ext = extOf(file.name);
        if (!ATTACH.extensions.includes(ext))
          return { ...base, status: "error", error: "Use PDF, Word, text or an image." };
        const limit = ext === ".pdf" ? ATTACH.maxPdfBytes : ATTACH.maxOtherBytes;
        if (file.size > limit)
          return {
            ...base,
            status: "error",
            error: ext === ".pdf" ? `PDFs must be under ${limit / 1024 / 1024} MB.` : `Must be under ${limit / 1024 / 1024} MB.`,
          };
        room--;
        return { ...base, status: "uploading", file };
      });
      setItems((prev) => [...prev, ...added]);

      // Upload each valid file. (Done here, not inside setItems: React may run that function twice.)
      for (const it of added.filter((a) => a.status === "uploading")) {
        uploadFile(it.file)
          .unwrap()
          .then((saved) =>
            update(it.key, { status: "ready", id: saved.id, kind: saved.kind, pages: saved.pages, file: undefined })
          )
          .catch((err) =>
            update(it.key, { status: "error", error: getApiErrorMessage(err, "Upload failed."), file: undefined })
          );
      }
    },
    [items, uploadFile]
  );

  const remove = useCallback(
    (key) => {
      const it = items.find((x) => x.key === key);
      if (it?.id) deleteFile(it.id); // tidy up the server copy; a failure here doesn't matter
      setItems((prev) => prev.filter((x) => x.key !== key));
    },
    [items, deleteFile]
  );

  // After a question is sent, the chips are cleared (the files stay on the server with that answer).
  const clear = useCallback(() => setItems([]), []);
  // Put the chips back (after a follow-up that failed: the files are still on the server).
  const restore = useCallback((saved) => setItems(saved), []);

  return {
    items,
    add,
    remove,
    clear,
    restore,
    readyIds: items.filter((it) => it.status === "ready").map((it) => it.id),
    readyFiles: items.filter((it) => it.status === "ready").map(({ id, name, kind }) => ({ id, name, kind })),
    isUploading: items.some((it) => it.status === "uploading"),
  };
}
