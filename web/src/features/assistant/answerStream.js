import { API_BASE_URL } from "@/config/env";

// STREAMED ANSWERS (approved exception to "RTK Query only", see CLAUDE.md).
//
// RTK Query gives one reply per request, but a new answer takes up to a minute to write, so it's
// streamed instead: the server sends each piece of text as Claude writes it (server-sent events,
// see server/src/sse.js), then the finished answer. This file only reads that stream; the answer
// itself is page state (AssistantPage), and the history cache is refreshed with `answerSaved`
// from assistantApi once it's done.
//
// Before the text, the server reports what it's doing ("step" events: searching the books…), shown
// as a checklist while the teacher waits.
//
// Errors are thrown in RTK Query's shape ({ status, data: { error } }), so getApiErrorMessage
// reads them the same way as every other error. Stopping on purpose (the Stop button aborts
// `signal`) throws { status: "STOPPED" }, which the page treats as "not an error". The server sees
// the connection close and cancels the AI call, so nothing is saved or paid for after that.

// The server sends a heartbeat every 15 s while Claude is thinking, so a minute of silence means
// the connection is gone.
const SILENCE_LIMIT_MS = 60_000;

const networkError = () => ({ status: "FETCH_ERROR", error: "Network error" });
const cutOff = () => ({ status: "CUSTOM_ERROR", error: "The answer was cut off. Please try again." });
const stopped = () => ({ status: "STOPPED" });

/** True for the error thrown when the teacher pressed Stop. */
export const isStopped = (err) => err?.status === "STOPPED";

// One block of the stream ("event: x\ndata: {...}") → { event, data }, or null for heartbeats.
function parseEvent(block) {
  let event = "message";
  let data = "";
  for (const line of block.split("\n")) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) data += line.slice(5).trim();
  }
  if (!data) return null;
  try {
    return { event, data: JSON.parse(data) };
  } catch {
    return null;
  }
}

/**
 * POST `body` to `path` (/api/ask, /api/follow-up, /api/edit-question or /api/revise) and stream the answer.
 * `onStep({ key, label })` is called as each step starts (before the text), `onText(piece)` with each
 * piece of text as it arrives. Aborting `signal` stops the answer (it then throws { status: "STOPPED" }).
 * Resolves with the finished answer (exactly as saved, which is what should be shown in the end).
 */
export async function streamAnswer(path, body, { onText, onStep, signal } = {}) {
  if (signal?.aborted) throw stopped();
  const controller = new AbortController();
  signal?.addEventListener("abort", () => controller.abort(), { once: true });
  let silence;
  const resetSilence = () => {
    clearTimeout(silence);
    silence = setTimeout(() => controller.abort(), SILENCE_LIMIT_MS);
  };

  let response;
  try {
    resetSilence();
    response = await fetch(`${API_BASE_URL}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch {
    clearTimeout(silence);
    throw signal?.aborted ? stopped() : networkError();
  }

  // Checks that fail before the answer starts (an empty question, a missing conversation…) come back as JSON.
  if (!response.ok) {
    clearTimeout(silence);
    const data = await response.json().catch(() => null);
    throw { status: response.status, data };
  }
  if (!response.headers.get("content-type")?.includes("text/event-stream")) {
    clearTimeout(silence);
    return response.json(); // a plain JSON answer: nothing to stream
  }

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw cutOff(); // the stream ended without the finished answer
      resetSilence();
      buffer += value.replace(/\r\n/g, "\n");

      let end;
      while ((end = buffer.indexOf("\n\n")) !== -1) {
        const message = parseEvent(buffer.slice(0, end));
        buffer = buffer.slice(end + 2);
        if (!message) continue;
        if (message.event === "text") onText?.(message.data.text);
        else if (message.event === "step") onStep?.(message.data);
        else if (message.event === "done") return message.data;
        else if (message.event === "error") throw { status: "CUSTOM_ERROR", error: message.data.error, data: message.data };
      }
    }
  } catch (err) {
    if (signal?.aborted) throw stopped();
    if (err?.status) throw err;
    throw controller.signal.aborted ? cutOff() : networkError();
  } finally {
    clearTimeout(silence);
    reader.cancel().catch(() => {});
  }
}
