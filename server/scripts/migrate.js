// Create or update the database tables (server/migrations/*.sql that haven't run yet).
// The server also does this by itself when it starts; this is for doing it by hand.
//   npm run migrate
import { closeDb, migrate } from "../src/db.js";

try {
  const applied = await migrate();
  console.log(applied.length ? `Done: applied ${applied.join(", ")}` : "The database is up to date.");
} catch (err) {
  console.error(`Couldn't update the database: ${err.message}`);
  process.exitCode = 1;
} finally {
  await closeDb();
}
