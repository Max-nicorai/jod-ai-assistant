// The ONLY place that knows how the backend shapes its responses.
//
// The JOD server (server/src/index.js) returns plain JSON on success, and
// { error: "message" } with an HTTP error status on failure. It also recognises a
// { success: false, message } body sent with a 2xx status (some servers do that), so
// a failure is never mistaken for an answer.
//
// Rules: never throw, never log the body.

/** True for bodies like `{ success: false, message }` that arrive with HTTP 2xx. */
export function isEnvelopeFailure(body) {
  return body !== null && typeof body === "object" && body.success === false;
}
