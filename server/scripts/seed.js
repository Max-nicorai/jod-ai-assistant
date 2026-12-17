// Pre-fill the answer library with answers to common questions (FR5).
//
// For each question in scripts/seed-questions.json, for each listed JOD level,
// generate `variants` different answers (3–4 ideas per question × age group),
// so teachers get instant, reviewed answers for the most common requests.
//
// Run with:  npm run seed
// Re-running is safe: it only fills in what's missing.
// It calls the API many times (questions × levels × variants), so it takes a while.

import fs from "node:fs";
import { ask } from "../src/assistant.js";
import { findMatches } from "../src/library.js";
import { closeDb } from "../src/db.js";

if (!process.env.ANTHROPIC_API_KEY) {
  console.error("Missing ANTHROPIC_API_KEY. Copy .env.example to .env and put your key in it.");
  process.exit(1);
}

const { variants, questions } = JSON.parse(fs.readFileSync("scripts/seed-questions.json", "utf8"));

let created = 0;
for (const { question, levels } of questions) {
  for (const age of levels) {
    const details = { age };
    const have = (await findMatches(question, details)).map((e) => e.id);
    for (let v = have.length; v < variants; v++) {
      process.stdout.write(`[${age}] ${question.slice(0, 50)}… idea ${v + 1}/${variants} `);
      // excludeIds = answers we already have, so each new one is a different idea.
      const r = await ask(question, details, { excludeIds: have, fresh: true, origin: "seed" });
      // ask() still returns an answer it couldn't save; here that's money spent for nothing, so stop.
      if (!r.id && !r.offTopic) throw new Error("The answer couldn't be saved to the library (see the message above).");
      if (r.id) have.push(r.id);
      created++;
      console.log("✓");
    }
  }
}
console.log(`\nDone: ${created} new answers added to the library (database table library_entries).`);
await closeDb();
