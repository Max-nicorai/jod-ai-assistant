// THE DATABASE: PostgreSQL, where everything the app keeps is stored: teachers' history, the answer
// library, uploaded-file records, the cost log, and the book library (the list of books, their excerpts
// and the meaning-search vectors, with the pgvector extension). Only files themselves stay on disk: the
// PDFs in sources/ and teachers' attachments in uploads/.
//
//   DATABASE_URL=postgres://…   the real database (in development it runs in Docker: docker-compose.yml,
//                               `npm run db:up`)
//   DATABASE_URL=pglite:memory  an in-process PostgreSQL (PGlite, with pgvector), used by the tests so
//                               they run offline without Docker. pglite:<folder> keeps it in a folder instead.
//
// The tables are created and updated automatically on first use, from server/migrations/*.sql
// (each file runs once, in name order; the ones done are listed in schema_migrations). To change the
// tables, add a new numbered file; never edit one that has already run. `npm run migrate` runs them
// by hand.
//
// Use query(sql, params) for one statement and transaction(async (tx) => …) when several changes must
// all happen or none (tx.query works the same). Parameters are $1, $2…; pass JSON as
// JSON.stringify(value) with a ::jsonb cast (the pg driver would turn a JS array into a Postgres array).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MIGRATIONS_DIR = fileURLToPath(new URL("../migrations/", import.meta.url));
const MIGRATION_LOCK = 4_247_001; // any fixed number: two servers starting together don't both migrate

let ready = null; // Promise of the connected, migrated backend
const pending = new Set(); // statements still running (closeDb waits for them, e.g. the last log row)

/** Rows of one SQL statement. */
export function query(sql, params = []) {
  const job = database().then((backend) => backend.query(sql, params));
  pending.add(job);
  job.then(
    () => pending.delete(job),
    () => pending.delete(job)
  );
  return job;
}

/** Run `fn(tx)` in a transaction: everything it changes is saved together, or nothing is (if it throws). */
export async function transaction(fn) {
  return (await database()).transaction(fn);
}

/** Apply the migrations that haven't run yet. Returns their file names (empty when up to date). */
export async function migrate() {
  const backend = await database();
  return backend.applied;
}

/** Close the connection once the statements still running have finished (scripts call this at the end). */
export async function closeDb() {
  await Promise.allSettled([...pending]);
  const current = ready;
  ready = null;
  const backend = await current?.catch(() => null);
  await backend?.close();
}

function database() {
  ready ??= connect()
    .then(async (backend) => {
      backend.applied = await runMigrations(backend);
      if (backend.applied.length) console.log(`Database: applied ${backend.applied.join(", ")}`);
      return backend;
    })
    .catch((err) => {
      ready = null; // try again on the next request (e.g. the database was still starting)
      throw err;
    });
  return ready;
}

async function connect() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL isn't set in .env. Start the database with `npm run db:up` (see docker-compose.yml).");
  }
  return url.startsWith("pglite:") ? pgliteBackend(url.slice("pglite:".length)) : pgBackend(url);
}

// Each backend offers: query(sql, params) → rows · exec(sql) for several statements · transaction(fn) · close().
async function pgBackend(url) {
  const { default: pg } = await import("pg");
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  pool.on("error", (err) => console.error("Database connection error:", err.message));
  const wrap = (runner) => ({
    query: async (sql, params = []) => (await runner.query(sql, params)).rows,
    exec: async (sql) => void (await runner.query(sql)),
  });
  return {
    ...wrap(pool),
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await fn(wrap(client));
        await client.query("COMMIT");
        return result;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

async function pgliteBackend(where) {
  // Dev dependencies: only the tests use them.
  const [{ PGlite }, { vector }] = await Promise.all([import("@electric-sql/pglite"), import("@electric-sql/pglite-pgvector")]);
  const db = new PGlite({ ...(where && where !== "memory" && { dataDir: where }), extensions: { vector } });
  await db.waitReady;
  const wrap = (runner) => ({
    query: async (sql, params = []) => (await runner.query(sql, params)).rows,
    exec: async (sql) => void (await runner.exec(sql)),
  });
  return {
    ...wrap(db),
    transaction: (fn) => db.transaction((tx) => fn(wrap(tx))),
    close: () => db.close(),
  };
}

async function runMigrations(backend) {
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  return backend.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1)", [MIGRATION_LOCK]);
    await tx.exec(
      "CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())"
    );
    const done = new Set((await tx.query("SELECT name FROM schema_migrations")).map((r) => r.name));
    const applied = [];
    for (const file of files) {
      if (done.has(file)) continue;
      await tx.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8"));
      await tx.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
      applied.push(file);
    }
    return applied;
  });
}
