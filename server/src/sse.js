// STREAMING TO THE BROWSER (server-sent events).
//
// A new answer takes 30–60 seconds to write. Instead of making the teacher wait for all of it,
// the server passes each piece of text on as Claude writes it. The browser asks for this with the
// header "Accept: text/event-stream"; the reply then stays open and carries events like:
//
//   event: step            data: {"key":"search","label":"Searching JOD's books"} ← what's happening now
//   event: text            data: {"text":"## Warm-up\n"}        ← a piece of the answer (many of these)
//   event: done            data: { answer, sources, threadId, … } ← the finished answer, exactly as saved
//   event: error           data: {"error":"Something went wrong…"}
//
// "step" events come before the text: checking the answer library, searching the books, reading the
// teacher's files, planning. The browser shows them as a checklist, so the wait never feels stuck.
//
// "done" always carries the full answer, and the browser shows that one in the end: it's the version
// that was saved, so the screen always matches the history (e.g. after a refusal partway through,
// the text already shown is replaced by the polite off-topic reply).
//
// STOPPING: when the browser goes away before "done" (the teacher pressed Stop, reloaded or closed
// the page), sendAnswer aborts the work: the Claude request is cancelled, so we stop paying for it,
// and nothing is saved.
//
// Callers that don't ask for a stream (scripts, tests, curl) still get plain JSON.

const HEARTBEAT_MS = 15_000; // Claude may think for a while before writing: keep proxies from closing the line

/** True when the browser asked for a stream of events instead of one JSON reply. */
export const wantsStream = (req) => (req.headers.accept || "").includes("text/event-stream");

/**
 * Start an event stream on `res`. Returns { step, text, done, error }. Once the browser has gone away,
 * events are dropped (and sendAnswer stops the work).
 */
export function openStream(res, { heartbeatMs = HEARTBEAT_MS } = {}) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no", // nginx: don't hold the events back
  });
  res.flushHeaders?.();

  let open = true;
  const heartbeat = setInterval(() => open && res.write(": still writing\n\n"), heartbeatMs);
  res.on("close", () => {
    open = false;
    clearInterval(heartbeat);
  });

  const send = (event, data) => open && res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const end = () => {
    clearInterval(heartbeat);
    if (open) res.end();
    open = false;
  };

  return {
    step: (key, label) => send("step", { key, label }),
    text: (piece) => piece && send("text", { text: piece }),
    done: (data) => {
      send("done", data);
      end();
    },
    error: (message) => {
      send("error", { error: message });
      end();
    },
  };
}

/**
 * Answer a request (already checked), streamed or as one JSON reply.
 * `run({ onStep, onText, signal })` does the work: it reports progress with `onStep(key, label)`,
 * passes each piece of the answer to `onText`, and returns what to send at the end. `signal` is
 * aborted when the browser goes away before the answer is finished: pass it on to the AI call so
 * the AI stops writing (and we stop paying), and don't save anything.
 * `errorMessage(err)` is what the teacher sees when the work fails.
 */
export async function sendAnswer(req, res, run, { errorMessage = () => "Something went wrong. Please try again." } = {}) {
  const stream = wantsStream(req) ? openStream(res) : null;
  const stop = new AbortController();
  let finished = false;
  res.on("close", () => {
    if (!finished) stop.abort();
  });

  try {
    const payload = await run({ onStep: stream?.step, onText: stream?.text, signal: stop.signal });
    finished = true;
    if (stream) stream.done(payload);
    else res.json(payload);
  } catch (err) {
    finished = true;
    if (stop.signal.aborted) {
      console.log(`[stopped] ${req.method} ${req.originalUrl ?? req.url}: the teacher stopped the answer (nothing saved)`);
      return;
    }
    console.error(err);
    if (stream) stream.error(errorMessage(err));
    else res.status(500).json({ error: errorMessage(err) });
  }
}
