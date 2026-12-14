import { baseApi } from "@/api/baseApi";
import { API_BASE_URL } from "@/config/env";
import { API_PATHS } from "@/constants/api";

const LIST = [{ type: "Documents", id: "LIST" }];
const docUrl = (file, action = "") => `${API_PATHS.DOCUMENTS}/${encodeURIComponent(file)}${action}`;

/**
 * The address of a book's PDF, to read it in the browser (not an RTK Query endpoint: the browser's
 * own PDF viewer loads it). `removed`: a book from the removed list.
 */
export const documentFileUrl = (file, { removed = false } = {}) =>
  `${API_BASE_URL}${API_PATHS.DOCUMENTS}${removed ? "/removed" : ""}/${encodeURIComponent(file)}/file`;

// Document management: the books the assistant searches (server/src/documents.js).
// Every change refreshes the list. Adding returns at once; the server indexes the book in the
// background, and the page polls the list while anything is still being indexed.
export const documentsApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    // → { documents: [...], removed: [...], classUpdates: { chunks }, totalChunks, limits: { maxMb, maxPages } }
    getDocuments: build.query({
      query: () => API_PATHS.DOCUMENTS,
      providesTags: LIST,
    }),

    // Upload one PDF (multipart). → { file, title, pages, status: "queued" }
    addDocument: build.mutation({
      query: (file) => {
        const body = new FormData();
        body.append("file", file);
        return { url: API_PATHS.DOCUMENTS, method: "POST", body };
      },
      invalidatesTags: LIST,
    }),

    // Take a book out of the search (the server keeps it in sources/removed/).
    removeDocument: build.mutation({
      query: (file) => ({ url: docUrl(file), method: "DELETE" }),
      invalidatesTags: LIST,
    }),

    restoreDocument: build.mutation({
      query: (file) => ({ url: docUrl(file, "/restore"), method: "POST" }),
      invalidatesTags: LIST,
    }),

    reindexDocument: build.mutation({
      query: (file) => ({ url: docUrl(file, "/reindex"), method: "POST" }),
      invalidatesTags: LIST,
    }),

    // Delete a removed book for good (can't be undone).
    deleteRemovedDocument: build.mutation({
      query: (file) => ({ url: `${API_PATHS.DOCUMENTS}/removed/${encodeURIComponent(file)}`, method: "DELETE" }),
      invalidatesTags: LIST,
    }),
  }),
});

export const {
  useGetDocumentsQuery,
  useAddDocumentMutation,
  useRemoveDocumentMutation,
  useRestoreDocumentMutation,
  useReindexDocumentMutation,
  useDeleteRemovedDocumentMutation,
} = documentsApi;
