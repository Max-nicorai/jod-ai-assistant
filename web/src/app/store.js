import { configureStore } from "@reduxjs/toolkit";
import { setupListeners } from "@reduxjs/toolkit/query";
import { baseApi } from "@/api/baseApi";

// Server data (answers, the library) lives in RTK Query's cache (baseApi).
// Register feature slices here only for client-side state that isn't server data.
export const store = configureStore({
  reducer: {
    [baseApi.reducerPath]: baseApi.reducer,
  },
  middleware: (getDefaultMiddleware) =>
    getDefaultMiddleware({
      serializableCheck: {
        // File uploads pass a browser File object as the mutation argument, which RTK Query keeps in
        // state as `originalArgs`. A File isn't plain JSON, so skip just that spot in the check.
        ignoredPaths: [/^api\.mutations\.[^.]+\.originalArgs$/],
      },
    }).concat(baseApi.middleware),
});

setupListeners(store.dispatch);
