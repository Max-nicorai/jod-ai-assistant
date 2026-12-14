// Tests for the records of uploaded files (database table "uploads"). No API key needed.
import { test, after } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL = "pglite:memory"; // a real PostgreSQL inside the test process: no Docker needed
const files = await import("../src/files.js");
const { closeDb } = await import("../src/db.js");

after(() => closeDb());

const record = (id, clientId) => ({
  id,
  clientId,
  name: `${id}.pdf`,
  kind: "pdf",
  mime: "application/pdf",
  size: 1000,
  storedAs: `${id}.pdf`,
  pages: 2,
  uploadedAt: new Date().toISOString(),
});

test("several files can be looked up at once, in the order asked", async () => {
  await files.saveRecord(record("file-a", "anna"));
  await files.saveRecord(record("file-b", "anna"));
  const found = await files.getFiles(["file-b", "missing", "file-a", 42]);
  assert.deepEqual(found.map((f) => f.id), ["file-b", "file-a"]);
  assert.equal(found[0].clientId, "anna", "the owner comes back, so routes can check it");
});

test("a file record is saved once (importing again skips it)", async () => {
  assert.equal(await files.saveRecord(record("file-c", "ben")), true);
  assert.equal(await files.saveRecord(record("file-c", "ben")), false);
});
