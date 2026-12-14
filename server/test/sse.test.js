// Tests for streaming answers to the browser (server-sent events). No API key, no network.
// Run with:  npm test

import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { openStream, sendAnswer, wantsStream } from "../src/sse.js";

// A stand-in for Express's `res`: records what was written.
function fakeResponse() {
  const res = new EventEmitter();
  res.written = "";
  res.ended = false;
  res.writeHead = (status, headers) => Object.assign(res, { status, headers });
  res.write = (chunk) => {
    res.written += chunk;
    return true;
  };
  res.end = () => {
    res.ended = true;
  };
  return res;
}

// The events in what was written, as [{ event, data }].
const eventsIn = (text) =>
  text
    .split("\n\n")
    .filter((block) => block.startsWith("event:"))
    .map((block) => {
      const [eventLine, dataLine] = block.split("\n");
      return { event: eventLine.slice(7), data: JSON.parse(dataLine.slice(6)) };
    });

test("only requests that ask for a stream get one", () => {
  assert.equal(wantsStream({ headers: { accept: "text/event-stream" } }), true);
  assert.equal(wantsStream({ headers: { accept: "application/json" } }), false);
  assert.equal(wantsStream({ headers: {} }), false);
});

test("pieces of text, then the finished answer, then the stream ends", () => {
  const res = fakeResponse();
  const stream = openStream(res);
  assert.equal(res.status, 200);
  assert.match(res.headers["Content-Type"], /^text\/event-stream/);

  stream.text("## Warm-up\n");
  stream.text(""); // empty pieces aren't sent
  stream.text("Walk the space");
  stream.done({ answer: "## Warm-up\nWalk the space", threadId: "t1" });

  assert.deepEqual(eventsIn(res.written), [
    { event: "text", data: { text: "## Warm-up\n" } },
    { event: "text", data: { text: "Walk the space" } },
    { event: "done", data: { answer: "## Warm-up\nWalk the space", threadId: "t1" } },
  ]);
  assert.equal(res.ended, true);
});

test("a failure is sent as an error event", () => {
  const res = fakeResponse();
  openStream(res).error("Something went wrong talking to the AI.");
  assert.deepEqual(eventsIn(res.written), [{ event: "error", data: { error: "Something went wrong talking to the AI." } }]);
  assert.equal(res.ended, true);
});

test("after the browser goes away, nothing more is written", () => {
  const res = fakeResponse();
  const stream = openStream(res);
  res.emit("close");
  stream.text("too late");
  stream.done({ answer: "x" });
  assert.equal(res.written, "");
  assert.equal(res.ended, false);
});

test("a heartbeat keeps the line open while Claude is thinking", async () => {
  const res = fakeResponse();
  const stream = openStream(res, { heartbeatMs: 5 });
  await new Promise((resolve) => setTimeout(resolve, 20));
  stream.done({ answer: "x" });
  assert.match(res.written, /^: still writing\n\n/);
  const after = res.written;
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(res.written, after, "the heartbeat stops when the stream ends");
});

// A stand-in for Express's `req` that asks for a stream.
const streamRequest = () => ({ method: "POST", originalUrl: "/api/ask", headers: { accept: "text/event-stream" } });

test("progress steps are sent before the answer, in order", async () => {
  const res = fakeResponse();
  await sendAnswer(streamRequest(), res, async ({ onStep, onText }) => {
    onStep("search", "Searching JOD's books");
    onStep("found", "Found 5 excerpts in Drama Structures");
    onText("## Warm-up");
    return { answer: "## Warm-up" };
  });
  const events = eventsIn(res.written);
  assert.deepEqual(
    events.map((e) => e.event),
    ["step", "step", "text", "done"]
  );
  assert.deepEqual(events[1].data, { key: "found", label: "Found 5 excerpts in Drama Structures" });
  assert.equal(res.ended, true);
});

test("when the browser goes away (Stop), the work is told to stop and nothing more is sent", async () => {
  const res = fakeResponse();
  let saved = false;
  let aborted = false;
  await sendAnswer(streamRequest(), res, async ({ signal }) => {
    signal.addEventListener("abort", () => (aborted = true));
    res.emit("close"); // the teacher pressed Stop: the connection closes mid-answer
    if (signal.aborted) throw new Error("stopped by the teacher"); // what callClaude does
    saved = true; // never reached: the route only saves after the AI has finished
    return { answer: "x" };
  });
  assert.equal(aborted, true, "the AI call is cancelled");
  assert.equal(saved, false, "nothing is saved");
  assert.deepEqual(
    eventsIn(res.written).map((e) => e.event),
    [],
    "no error is shown to a teacher who stopped on purpose"
  );
});

test("closing after the answer is finished doesn't count as a stop", async () => {
  const res = fakeResponse();
  let signal;
  await sendAnswer(streamRequest(), res, async (work) => {
    signal = work.signal;
    return { answer: "done" };
  });
  res.emit("close"); // the normal end of the reply
  assert.equal(signal.aborted, false);
  assert.equal(eventsIn(res.written).at(-1).event, "done");
});

test("a real failure still shows the teacher a message", async () => {
  const res = fakeResponse();
  await sendAnswer(
    streamRequest(),
    res,
    async () => {
      throw new Error("AI is down");
    },
    { errorMessage: () => "Something went wrong talking to the AI." }
  );
  const [event] = eventsIn(res.written);
  assert.deepEqual(event, { event: "error", data: { error: "Something went wrong talking to the AI." } });
});
