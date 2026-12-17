import { baseApi } from "@/api/baseApi";
import { API_PATHS } from "@/constants/api";

// This browser's question history: past questions, every answer shown, and attached files.
// Reading it never calls the AI. (The server knows the browser by an anonymous cookie.)
export const historyApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    // [{ id, question, title, pinned, details, files, answerCount, offTopic, createdAt, updatedAt }]:
    // pinned first, then newest first. `title` = the teacher's own name for it (null = show the question).
    getHistory: build.query({
      query: () => API_PATHS.HISTORY,
      providesTags: [{ type: "History", id: "LIST" }],
    }),

    // One past question with all its answers: { id, question, details, files, answers: [...] }.
    getHistoryItem: build.query({
      query: (id) => `${API_PATHS.HISTORY}/${encodeURIComponent(id)}`,
      providesTags: (result, error, id) => [{ type: "History", id }],
    }),

    // Rename and/or pin a conversation: { id, title?, pinned? } → { id, title, pinned }. A title of ""
    // shows the question again. The panel changes at once (optimistic), and goes back if the server says no.
    updateHistoryItem: build.mutation({
      query: ({ id, ...changes }) => ({ url: `${API_PATHS.HISTORY}/${encodeURIComponent(id)}`, method: "PATCH", body: changes }),
      async onQueryStarted({ id, title, pinned }, { dispatch, queryFulfilled }) {
        const patch = dispatch(
          historyApi.util.updateQueryData("getHistory", undefined, (items) => {
            const index = items.findIndex((it) => it.id === id);
            if (index < 0) return;
            const item = items[index];
            if (title !== undefined) item.title = title.trim() || null;
            if (pinned !== undefined) {
              item.pinned = pinned;
              if (pinned) items.unshift(...items.splice(index, 1)); // the newest pin goes on top
            }
          })
        );
        try {
          await queryFulfilled;
        } catch {
          patch.undo();
        }
      },
      invalidatesTags: (result, error, { id }) => [
        { type: "History", id: "LIST" },
        { type: "History", id },
      ],
    }),

    // Remove it from this browser's history, with its attached files (JOD's answer library keeps the answers).
    // Invalidates the item's own copy too, so the Back button doesn't show a deleted question.
    deleteHistoryItem: build.mutation({
      query: (id) => ({ url: `${API_PATHS.HISTORY}/${encodeURIComponent(id)}`, method: "DELETE" }),
      invalidatesTags: (result, error, id) => [
        { type: "History", id: "LIST" },
        { type: "History", id },
      ],
    }),

    // "Clear history": every question of this browser, with their files. Returns { ok, deleted }.
    // Invalidates every History tag, so no deleted question stays cached (e.g. for the Back button).
    clearHistory: build.mutation({
      query: () => ({ url: API_PATHS.HISTORY, method: "DELETE" }),
      invalidatesTags: ["History"],
    }),
  }),
});

export const {
  useGetHistoryQuery,
  useGetHistoryItemQuery,
  useLazyGetHistoryItemQuery,
  useUpdateHistoryItemMutation,
  useDeleteHistoryItemMutation,
  useClearHistoryMutation,
} = historyApi;
