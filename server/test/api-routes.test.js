// Tests that need the whole server (index.js), started as its own process on a free port, with an empty
// in-memory database and an empty working folder, so nothing real is read or changed. No API key needed.
// Run with:  npm test

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SERVER = fileURLToPath(new URL("../src/index.js", import.meta.url));
const ACCOUNT = { username: "test.teacher", password: "correct horse" };
let folder, server, base, cookie;

async function freePort() {
  const probe = net.createServer().listen(0);
  await once(probe, "listening");
  const { port } = probe.address();
  probe.close();
  await once(probe, "close");
  return port;
}

before(async () => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "jod-api-"));
  fs.mkdirSync(path.join(folder, "sources"));
  const port = await freePort();
  base = `http://localhost:${port}`;
  server = spawn(process.execPath, [SERVER], {
    cwd: folder,
    env: {
      ...process.env,
      PORT: String(port),
      DATABASE_URL: "pglite:memory",
      EMBED_PROVIDER: "fake",
      SOURCES_DIR: path.join(folder, "sources"),
      ANTHROPIC_API_KEY: "test",
      AUTH_USERNAME: ACCOUNT.username,
      AUTH_PASSWORD: ACCOUNT.password,
      SESSION_SECRET: "test-secret",
    },
  });
  let output = "";
  await new Promise((resolve, reject) => {
    const read = (data) => {
      output += data;
      if (output.includes("JOD API running")) resolve();
    };
    server.stdout.on("data", read);
    server.stderr.on("data", read);
    server.once("exit", () => reject(new Error(`The server stopped: ${output}`)));
  });
  const login = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(ACCOUNT),
  });
  assert.equal(login.status, 200);
  cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
});

after(async () => {
  if (server && server.exitCode === null) {
    server.kill();
    await once(server, "exit");
  }
  fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

for (const method of ["GET", "POST"]) {
  test(`${method} to an unknown /api address gets a JSON 404, not the web page`, async () => {
    const res = await fetch(`${base}/api/no-such-route`, { method, headers: { cookie } });
    assert.equal(res.status, 404);
    assert.match(res.headers.get("content-type"), /application\/json/);
    assert.deepEqual(await res.json(), { error: "Unknown API route." });
  });
}

test("a known /api address still works", async () => {
  const res = await fetch(`${base}/api/levels`, { headers: { cookie } });
  assert.equal(res.status, 200);
});
