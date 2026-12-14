// Run the  10 sample questions (the "golden set") plus one off-topic
// question, and build a demo report comparing GENERIC AI vs the JOD ASSISTANT.
//
// Run with:  npm run golden
// Output:    results/demo-report.html   (open in a browser: this is what you show)
//            results/golden-<date>.json (raw data)
//
// Note: this calls the real API about 21 times and takes a few minutes.
// The JOD answers are also saved to the answer library.

import fs from "node:fs";
import { ask, askGeneric } from "../src/assistant.js";
import { closeDb } from "../src/db.js";

if (!process.env.ANTHROPIC_API_KEY) {
  console.error("Missing ANTHROPIC_API_KEY. Copy .env.example to .env and put your key in it.");
  process.exit(1);
}

const QUESTIONS = [
  "I have to teach voice modulation. What shall I start with?",
  "There is a 20 min skit for competition next week. I have 5 days and 8 students. How can I plan? What skit shall I take?",
  "I want a script on climate change for grade 3 with animal characters.",
  "What do I do to integrate fractions with my puppetry lesson?",
  "I have 25 mins with a class of 32 children every week for the next 3 months. Make me a plan that includes a good process and I can prepare them for a group presentation too.",
  "I am preparing a middle schooler for a mono acting competition. What monologues can I look at?",
  "I need help to design the annual school production, we are doing Alice in the Wonderland.",
  "I have been asked to conduct a body expression session for my colleagues in school. Can you make a 90 min lesson plan?",
  "I have to put together a show with my colleagues for children's day, please give me some ideas.",
  "I need a quick activity based drama session plan focusing on facial expression.",
];
const OFF_TOPIC = "What's the best pizza place near me?"; // must be refused (FR3)

const rows = [];
for (const [i, q] of QUESTIONS.entries()) {
  process.stdout.write(`(${i + 1}/${QUESTIONS.length}) ${q.slice(0, 55)}… `);
  // fresh: true = always generate a new answer (don't serve from the answer library).
  // Both versions run at the same time to save waiting.
  const [jod, generic] = await Promise.all([ask(q, {}, { fresh: true, origin: "seed" }), askGeneric(q)]);
  rows.push({ question: q, jod, generic });
  console.log("✓");
}
process.stdout.write(`(off-topic) ${OFF_TOPIC} `);
const offTopic = await ask(OFF_TOPIC, {}, { fresh: true });
console.log(offTopic.offTopic ? "→ refused ✓" : "→ NOT refused ✗ (check the prompt)");

const data = {
  generatedAt: new Date().toISOString(),
  model: process.env.MODEL || "claude-opus-5-5",
  rows,
  offTopic,
};
fs.mkdirSync("results", { recursive: true });
fs.writeFileSync(`results/golden-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 1));

// Build the HTML demo report from the template.
const template = fs.readFileSync("scripts/report-template.html", "utf8");
const safeJson = JSON.stringify(data).replace(/</g, "\\u003c"); // safe to embed in <script>
fs.writeFileSync("results/demo-report.html", template.replace("/*__DATA__*/null", safeJson));

console.log("\nReport: results/demo-report.html (open it in your browser)");
await closeDb();
