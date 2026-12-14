import { baseApi } from "@/api/baseApi";
import { API_PATHS } from "@/constants/api";

// Everything the assistant feature asks the server for.
export const assistantApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    // JOD age levels for the dropdown. They rarely change, so keep them cached for an hour.
    getLevels: build.query({
      query: () => API_PATHS.LEVELS,
      keepUnusedDataFor: 3600,
    }),

    // Asking (/api/ask), follow-ups (/api/follow-up) and changing part of an answer (/api/revise)
    // aren't here: their answers are streamed piece by piece, which RTK Query can't do
    // (see ./answerStream.js and `answerSaved` below).

    // Undo the latest change to part of an answer → { answerId, threadId, answer, sources, editCount }.
    undoEdit: build.mutation({
      query: (body) => ({ url: API_PATHS.REVISE_UNDO, method: "POST", body }),
      invalidatesTags: (result, error, body) => [
        { type: "History", id: "LIST" },
        { type: "History", id: body.threadId },
      ],
    }),

    // Upload one attachment → { id, name, kind, size, pages }.
    // Sent as multipart FormData (the browser sets the right Content-Type itself).
    uploadFile: build.mutation({
      query: (file) => {
        const body = new FormData();
        body.append("file", file);
        return { url: API_PATHS.FILES, method: "POST", body };
      },
    }),

    // Remove an attachment the teacher took off before asking.
    deleteFile: build.mutation({
      query: (id) => ({ url: `${API_PATHS.FILES}/${encodeURIComponent(id)}`, method: "DELETE" }),
    }),
  }),
});

export const { useGetLevelsQuery, useUploadFileMutation, useDeleteFileMutation, useUndoEditMutation } = assistantApi;

/**
 * After a streamed answer: the server has saved it to this browser's history, so refresh the
 * history list and that conversation's page. Use: dispatch(answerSaved(threadId)).
 */
export const answerSaved = (threadId) =>
  baseApi.util.invalidateTags([{ type: "History", id: "LIST" }, ...(threadId ? [{ type: "History", id: threadId }] : [])]);
