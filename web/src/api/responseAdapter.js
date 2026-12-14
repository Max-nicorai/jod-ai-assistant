// The ONLY place that knows how the backend shapes its responses.
//
// The JOD server (server/src/index.js) returns plain JSON on success, and
// { error: "message" } with an HTTP error status on failure. These helpers also
// accept the common { data: X } / { success, data, message } envelopes, so a
// future backend change only needs updating here.
//
// Rules: never throw, never log the body.

const ENVELOPE_META_KEYS = new Set([
  "success", "status", "statusCode", "code", "message", "meta", "timestamp", "errors", "error",
]);

const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** True for bodies like `{ success: false, message }` that arrive with HTTP 2xx. */
export function isEnvelopeFailure(body) {
  return isPlainObject(body) && body.success === false;
}

/**
 * Unwraps `{ data: X }` / `{ success, data: X, message }` envelopes.
 * It unwraps only when every other key is envelope metadata, so a resource that merely
 * has a `data` field is returned unchanged.
 */
export function unwrapEnvelope(body) {
  if (!isPlainObject(body) || !("data" in body)) return body;
  const onlyMeta = Object.keys(body).every((key) => key === "data" || ENVELOPE_META_KEYS.has(key));
  return onlyMeta ? body.data : body;
}

/** For feature endpoints: `transformResponse: unwrapData`. */
export const unwrapData = (body) => unwrapEnvelope(body);
