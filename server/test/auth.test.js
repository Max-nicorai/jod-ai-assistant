// Login: the demo account, the signed session cookie, and the wrong-password limit.

import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { SESSION_MS, checkCredentials, createLoginLimiter, createSession, readSession } from "../src/auth.js";

beforeEach(() => {
  process.env.AUTH_USERNAME = "test.teacher";
  process.env.AUTH_PASSWORD = "correct horse";
  process.env.AUTH_NAME = "Test Teacher";
  process.env.SESSION_SECRET = "test-secret";
});

test("only the right username and password log in", () => {
  assert.deepEqual(checkCredentials("test.teacher", "correct horse"), { username: "test.teacher", name: "Test Teacher" });
  assert.ok(checkCredentials("  Test.Teacher ", "correct horse"), "the username ignores case and spaces");
  assert.equal(checkCredentials("test.teacher", "Correct horse"), null, "the password is exact");
  assert.equal(checkCredentials("someone", "correct horse"), null);
  assert.equal(checkCredentials("test.teacher", ""), null);
  assert.equal(checkCredentials(undefined, undefined), null);
});

test("nobody can log in when no account is set up", () => {
  delete process.env.AUTH_PASSWORD;
  assert.equal(checkCredentials("test.teacher", ""), null);
  assert.equal(checkCredentials("test.teacher", "undefined"), null);
});

test("a session cookie gives back its user until it expires", () => {
  const now = Date.now();
  const cookie = createSession({ username: "test.teacher", name: "Test Teacher" }, now);
  assert.deepEqual(readSession(cookie, now + 1000), { username: "test.teacher", name: "Test Teacher" });
  assert.equal(readSession(cookie, now + SESSION_MS + 1), null, "expired");
});

test("a changed or forged session cookie is refused", () => {
  const cookie = createSession({ username: "test.teacher", name: "Test Teacher" });
  const [data, signature] = cookie.split(".");
  const forged = Buffer.from(JSON.stringify({ u: "test.teacher", n: "x", exp: Date.now() + 10 ** 9 })).toString("base64url");
  assert.equal(readSession(`${forged}.${signature}`), null);
  assert.equal(readSession(`${data}.${signature.slice(0, -2)}xx`), null);
  assert.equal(readSession(data), null);
  assert.equal(readSession(undefined), null);

  process.env.SESSION_SECRET = "another-secret";
  assert.equal(readSession(cookie), null, "a new secret logs everyone out");
});

test("changing the account in .env logs the old account out", () => {
  const cookie = createSession({ username: "test.teacher", name: "Test Teacher" });
  process.env.AUTH_USERNAME = "new.teacher";
  assert.equal(readSession(cookie), null);
});

test("after 5 wrong passwords, one address must wait", () => {
  const limiter = createLoginLimiter({ max: 5, windowMs: 15 * 60 * 1000 });
  const start = 1_000_000;
  for (let i = 0; i < 4; i++) limiter.failed("1.2.3.4", start);
  assert.equal(limiter.waitMinutes("1.2.3.4", start), 0);
  limiter.failed("1.2.3.4", start);
  assert.equal(limiter.waitMinutes("1.2.3.4", start + 60_000), 14);
  assert.equal(limiter.waitMinutes("5.6.7.8", start), 0, "other addresses aren't affected");
  assert.equal(limiter.waitMinutes("1.2.3.4", start + 15 * 60 * 1000), 0, "the wait ends");

  limiter.failed("9.9.9.9", start);
  limiter.succeeded("9.9.9.9");
  for (let i = 0; i < 4; i++) limiter.failed("9.9.9.9", start);
  assert.equal(limiter.waitMinutes("9.9.9.9", start), 0, "a correct login clears the count");
});
