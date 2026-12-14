// LOGIN: one demo account for now, so only people with the credentials can use the assistant.
//
// The account comes from .env (AUTH_USERNAME, AUTH_PASSWORD, optional AUTH_NAME). After a correct
// login the server sets a signed, httpOnly session cookie ("jod_session"): page scripts can't read
// it, and it can't be changed without the server's secret (SESSION_SECRET). Nothing is stored on
// the server, so there's no session table yet; when real accounts come (with the database), the
// users move to a table with hashed passwords and this file is where that plugs in.
//
// Wrong passwords are limited per IP address (see loginLimiter), so guessing is slow.

import crypto from "node:crypto";

export const SESSION_COOKIE = "jod_session";
const SESSION_HOURS = 12; // a teaching day: log in once in the morning
export const SESSION_MS = SESSION_HOURS * 60 * 60 * 1000;

// Without SESSION_SECRET a random one is made at each start: it works, but everyone is logged out
// whenever the server restarts.
let generatedSecret = null;
function secret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  generatedSecret ??= crypto.randomBytes(32).toString("hex");
  return generatedSecret;
}

/** The demo account from .env, or null if it isn't set up (then nobody can log in). */
export function configuredAccount() {
  const username = process.env.AUTH_USERNAME?.trim();
  const password = process.env.AUTH_PASSWORD;
  if (!username || !password) return null;
  return { username, password, name: process.env.AUTH_NAME?.trim() || "Demo teacher" };
}

// Compare without leaking how much matched through timing (hashing first makes the lengths equal).
const sameText = (a, b) =>
  crypto.timingSafeEqual(crypto.createHash("sha256").update(String(a)).digest(), crypto.createHash("sha256").update(String(b)).digest());

/** The user (without the password) if the username and password are right, else null. */
export function checkCredentials(username, password) {
  const account = configuredAccount();
  if (!account || typeof username !== "string" || typeof password !== "string") return null;
  // Usernames ignore upper/lower case and spaces around them; passwords must match exactly.
  const userOk = sameText(username.trim().toLowerCase(), account.username.toLowerCase());
  const passwordOk = sameText(password, account.password);
  return userOk && passwordOk ? { username: account.username, name: account.name } : null;
}

const sign = (data) => crypto.createHmac("sha256", secret()).update(data).digest("base64url");

/** A session cookie value for `user`: "<data>.<signature>", valid for SESSION_HOURS. */
export function createSession(user, now = Date.now()) {
  const data = Buffer.from(JSON.stringify({ u: user.username, n: user.name, exp: now + SESSION_MS })).toString("base64url");
  return `${data}.${sign(data)}`;
}

/**
 * The user of a session cookie, or null if it's missing, changed, expired, or for an account
 * that's no longer in .env (changing AUTH_USERNAME logs everyone out).
 */
export function readSession(value, now = Date.now()) {
  if (typeof value !== "string") return null;
  const [data, signature, extra] = value.split(".");
  if (!data || !signature || extra !== undefined) return null;
  const expected = sign(data);
  if (signature.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  let session;
  try {
    session = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const account = configuredAccount();
  if (!account || session.u !== account.username || !(session.exp > now)) return null;
  return { username: session.u, name: session.n || account.name };
}

/**
 * Wrong-password limit: after `max` failed logins from one address within `windowMs`, further
 * tries are refused until the window has passed. A correct login clears the count.
 */
export function createLoginLimiter({ max = 5, windowMs = 15 * 60 * 1000 } = {}) {
  const failures = new Map(); // key → { count, since }
  const current = (key, now) => {
    const entry = failures.get(key);
    if (entry && now - entry.since >= windowMs) failures.delete(key);
    return failures.get(key);
  };
  return {
    /** Minutes to wait before trying again, or 0 if a try is allowed now. */
    waitMinutes(key, now = Date.now()) {
      const entry = current(key, now);
      return entry && entry.count >= max ? Math.ceil((entry.since + windowMs - now) / 60000) : 0;
    },
    failed(key, now = Date.now()) {
      if (failures.size > 10_000) for (const k of failures.keys()) current(k, now); // forget old entries
      const entry = current(key, now) ?? { count: 0, since: now };
      entry.count += 1;
      failures.set(key, entry);
    },
    succeeded(key) {
      failures.delete(key);
    },
  };
}
