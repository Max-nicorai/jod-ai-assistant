import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query/react";
import { API_BASE_URL } from "@/config/env";
import { REQUEST_TIMEOUT_MS } from "@/constants/api";
import { isEnvelopeFailure } from "./responseAdapter";

// Login uses an httpOnly session cookie set by the server (see server/src/auth.js): the browser sends
// it with every request, so there's no token to store or refresh here.
const fetchQuery = fetchBaseQuery({
  baseUrl: API_BASE_URL,
  timeout: REQUEST_TIMEOUT_MS,
});

/** fetchBaseQuery + turns 2xx `{ success: false }` envelopes into errors (one error shape everywhere). */
const baseQueryWithEnvelope = async (args, api, extraOptions) => {
  const result = await fetchQuery(args, api, extraOptions);
  if (!result.error && isEnvelopeFailure(result.data)) {
    const error = typeof result.data.message === "string" ? result.data.message : "Request failed.";
    return { error: { status: "CUSTOM_ERROR", error, data: result.data }, meta: result.meta };
  }
  return result;
};

/**
 * The session ended (expired, or logged out in another tab): any 401 makes the "who is logged in"
 * query (tag "Auth") ask again, and the route guard then sends the teacher to the login page.
 * A wrong password at login is also a 401, but that's the login form's own error.
 */
const baseQueryWithReauth = async (args, api, extraOptions) => {
  const result = await baseQueryWithEnvelope(args, api, extraOptions);
  if (result.error?.status === 401 && api.endpoint !== "login") {
    api.dispatch(sessionEnded());
  }
  return result;
};

// The single API for the whole app. Each feature adds its endpoints with injectEndpoints().
export const baseApi = createApi({
  reducerPath: "api",
  baseQuery: baseQueryWithReauth,
  tagTypes: ["Auth", "History", "Documents"], // add each feature's tag types here
  endpoints: () => ({}),
});

/** "Check the login again" (the route guard then shows the login page). Also for streamed answers,
 *  which don't go through RTK Query: dispatch(sessionEnded()) when one fails with a 401. */
export const sessionEnded = () => baseApi.util.invalidateTags(["Auth"]);
