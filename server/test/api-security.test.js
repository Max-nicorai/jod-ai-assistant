// Tests of the two security checks in index.js, with real HTTP requests:
//   1. nothing under /api works without logging in
//   2. a browser only reaches its own conversations and files, even when logged in with the same account
// The database is in memory, the uploads go to a temporary folder, and Claude is a stub. No API key needed.
// Run with:  npm test

import { test, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "jod-security-"));
const START_FOLDER = process.cwd();
process.chdir(TMP); // uploads/ is made in the folder the server runs in
process.env.SOURCES_DIR = path.join(TMP, "sources");
process.env.DATABASE_URL = "pglite:memory";
process.env.EMBED_PROVIDER = "fake";
process.env.ANTHROPIC_API_KEY = "test"; // never used: see the stub
process.env.AUTH_USERNAME = "test.teacher";
process.env.AUTH_PASSWORD = "correct horse";
process.env.SESSION_SECRET = "test-secret";

const { Messages } = await import("@anthropic-ai/sdk/resources/beta/messages");
const claude = mock.method(Messages.prototype, "stream", () => ({
  on() {},
  abort() {},
  finalMessage: async () => ({ model: "stub", stop_reason: "end_turn", content: [{ type: "text", text: "A mirror game." }], usage: {} }),
}));
const { app } = await import("../src/index.js");
const { SESSION_MS, createSession } = await import("../src/auth.js");
const { getThread, recordAnswer } = await import("../src/history.js");
const { whenWritten } = await import("../src/vectorstore.js");
const { closeDb } = await import("../src/db.js");

const user = { username: "test.teacher", name: "Test Teacher" };
const ANA = crypto.randomUUID(); // two browsers (two teachers) sharing the one login
const BEN = crypto.randomUUID();
let server, base, anaChat, anaAnswer, anaFile, benChat, benAnswer;

// Send a request as one browser. `session: null` = not logged in.
async function send(method, url, { browser = BEN, session = createSession(user), body } = {}) {
  const cookie = [browser && `jod_client=${browser}`, session && `jod_session=${session}`].filter(Boolean).join("; ");
  const form = body instanceof FormData;
  const res = await fetch(base + url, {
    method,
    headers: { cookie, ...(body && !form && { "Content-Type": "application/json" }) },
    body: body && (form ? body : JSON.stringify(body)),
  });
  const text = await res.text();
  return { status: res.status, text, json: res.headers.get("content-type")?.includes("json") ? JSON.parse(text) : null };
}

async function uploadAs(browser, name, text) {
  const body = new FormData();
  body.append("file", new Blob([text], { type: "text/plain" }), name);
  const res = await send("POST", "/api/files", { browser, body });
  assert.equal(res.status, 201);
  return res.json;
}

const result = { id: null, answer: "Stand in a circle and mirror your partner.", sources: [], offTopic: false, fromLibrary: false };

before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://localhost:${server.address().port}`;

  anaFile = await uploadAs(ANA, "ana-notes.txt", "Ana's private class notes about her students.");
  const chat = await recordAnswer(ANA, { question: "Ana's question", files: [anaFile], result });
  anaChat = chat.id;
  anaAnswer = chat.answers[0].id;
  const other = await recordAnswer(BEN, { question: "Ben's question", result });
  benChat = other.id;
  benAnswer = other.answers[0].id;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await whenWritten();
  await closeDb();
  process.chdir(START_FOLDER);
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5 });
});

// ---------- 1. logged in? ----------

// Every address the server knows, read from the server itself: a new one is tested without being added here.
const routes = app.router.stack
  .filter((layer) => layer.route)
  .flatMap(({ route }) => Object.keys(route.methods).map((method) => [method.toUpperCase(), route.path]))
  .filter(([, address]) => address.startsWith("/api/"));
const OPEN = ["POST /api/auth/login", "POST /api/auth/logout", "GET /api/auth/me"]; // the login page needs these

test("every /api address except the login ones needs a login", async () => {
  const names = routes.map(([method, address]) => `${method} ${address}`);
  assert.ok(names.length > 20, "the list of addresses was read");
  for (const open of OPEN) assert.ok(names.includes(open));

  for (const [method, address] of routes) {
    if (OPEN.includes(`${method} ${address}`)) continue;
    const url = address.replace(/:\w+/g, "x");
    const res = await send(method, url, { session: null });
    assert.equal(res.status, 401, `${method} ${address} without a login`);
    assert.deepEqual(Object.keys(res.json), ["error"], `${method} ${address} gives nothing away`);
  }
});

test("a changed or expired session isn't a login", async () => {
  const good = createSession(user);
  const [data, signature] = good.split(".");
  const forged = Buffer.from(JSON.stringify({ u: user.username, n: "Someone else", exp: Date.now() + SESSION_MS })).toString("base64url");
  const bad = { "other data": `${forged}.${signature}`, "no signature": data, expired: createSession(user, Date.now() - SESSION_MS - 1000) };
  for (const [what, session] of Object.entries(bad)) {
    assert.equal((await send("GET", "/api/history", { session })).status, 401, what);
  }
  assert.equal((await send("GET", "/api/history", { session: good })).status, 200, "the real one works");
});

// Behind Caddy every request arrives from the same machine; Caddy passes on who the visitor is (see "trust proxy").
const loginFrom = (address, password, proto = "https") =>
  fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": address, "X-Forwarded-Proto": proto },
    body: JSON.stringify({ username: user.username, password }),
  });

test("behind the proxy, one person's wrong passwords don't lock out anyone else", async () => {
  for (let i = 0; i < 5; i++) assert.equal((await loginFrom("203.0.113.1", "wrong")).status, 401);
  assert.equal((await loginFrom("203.0.113.1", "correct horse")).status, 429, "the guesser has to wait");
  assert.equal((await loginFrom("203.0.113.2", "correct horse")).status, 200, "someone else can log in");
  // Writing an address of your own in front doesn't help: only the one the proxy added counts.
  assert.equal((await loginFrom("198.51.100.9, 203.0.113.1", "correct horse")).status, 429, "still the guesser");
});

test("behind the proxy, the cookies are only sent over https", async () => {
  const cookies = async (proto) => (await loginFrom("203.0.113.3", "correct horse", proto)).headers.getSetCookie();
  const secure = await cookies("https");
  assert.equal(secure.length, 2, "the login and the browser id");
  for (const cookie of secure) assert.match(cookie, /; Secure/);
  for (const cookie of await cookies("http")) assert.doesNotMatch(cookie, /; Secure/, "plain http (development) still works");
});

// ---------- 2. yours? ----------

test("the owner reaches their own conversation and file", async () => {
  assert.equal((await send("GET", `/api/history/${anaChat}`, { browser: ANA })).json.question, "Ana's question");
  assert.match((await send("GET", `/api/files/${anaFile.id}`, { browser: ANA })).text, /private class notes/);
  assert.equal((await send("GET", `/api/history/${anaChat}/answers/${anaAnswer}/pdf`, { browser: ANA })).status, 200);
});

test("another browser can't read, change or delete a conversation, or ask about it", async () => {
  const part = { start: 0, end: 5, original: result.answer.slice(0, 5) };
  const attempts = [
    ["GET", `/api/history/${anaChat}`],
    ["GET", `/api/history/${anaChat}/answers/${anaAnswer}/pdf`],
    ["PATCH", `/api/history/${anaChat}`, { title: "Ben was here" }],
    ["DELETE", `/api/history/${anaChat}`],
    ["POST", "/api/follow-up", { threadId: anaChat, question: "What did she ask?" }],
    ["POST", "/api/edit-question", { threadId: anaChat, answerId: anaAnswer, question: "Changed" }],
    ["POST", "/api/revise", { threadId: anaChat, answerId: anaAnswer, instruction: "Make it shorter", ...part }],
    ["POST", "/api/revise/undo", { threadId: anaChat, answerId: anaAnswer }],
    // Their own conversation, with someone else's answer in it:
    ["GET", `/api/history/${benChat}/answers/${anaAnswer}/pdf`],
    ["POST", "/api/revise", { threadId: benChat, answerId: anaAnswer, instruction: "Make it shorter", ...part }],
  ];
  const before = await getThread(ANA, anaChat);
  const calls = claude.mock.callCount();
  for (const [method, url, body] of attempts) {
    const res = await send(method, url, { body });
    assert.equal(res.status, 404, `${method} ${url}`);
    assert.doesNotMatch(res.text, /Ana|circle/, `${method} ${url} gives nothing away`);
  }
  assert.equal(claude.mock.callCount(), calls, "Claude was never asked");
  assert.deepEqual(await getThread(ANA, anaChat), before, "nothing changed");
});

test("another browser's conversations aren't in the list, and clearing the history leaves them alone", async () => {
  assert.deepEqual((await send("GET", "/api/history")).json.map((t) => t.id), [benChat]);
  const visitor = crypto.randomUUID();
  assert.equal((await send("DELETE", "/api/history", { browser: visitor })).json.deleted, 0);
  assert.ok(await getThread(ANA, anaChat));
  assert.ok(await getThread(BEN, benChat));
});

test("another browser can't open, delete or attach a file", async () => {
  const calls = claude.mock.callCount();
  assert.equal((await send("GET", `/api/files/${anaFile.id}`)).status, 404);
  assert.equal((await send("DELETE", `/api/files/${anaFile.id}`)).status, 404);
  assert.equal((await send("POST", "/api/ask", { body: { question: "Sum up this file", fileIds: [anaFile.id] } })).status, 400);
  const followUp = { threadId: benChat, question: "Sum up this file", fileIds: [anaFile.id] };
  assert.equal((await send("POST", "/api/follow-up", { body: followUp })).status, 400);
  assert.equal(claude.mock.callCount(), calls, "Claude was never asked");
  assert.match((await send("GET", `/api/files/${anaFile.id}`, { browser: ANA })).text, /private class notes/, "still there");
});

test("asking with another browser's conversation id starts a new conversation instead of joining it", async () => {
  const before = await getThread(ANA, anaChat);
  const res = await send("POST", "/api/ask", { body: { question: "A game about trust", threadId: anaChat } });
  assert.equal(res.status, 200);
  assert.equal(res.json.answer, "A mirror game.");
  assert.notEqual(res.json.threadId, anaChat);
  assert.equal((await getThread(BEN, res.json.threadId)).question, "A game about trust");
  assert.deepEqual(await getThread(ANA, anaChat), before);
});

test("a browser can still change its own answer's conversation", async () => {
  const res = await send("PATCH", `/api/history/${benChat}`, { body: { title: "Trust games" } });
  assert.equal(res.status, 200);
  assert.equal((await getThread(BEN, benChat)).title, "Trust games");
  assert.equal((await send("GET", `/api/history/${benChat}/answers/${benAnswer}/pdf`)).status, 200);
});
