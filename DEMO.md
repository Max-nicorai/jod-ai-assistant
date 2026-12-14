# Demo script: JOD Drama Teaching Assistant MVP (about 10 minutes)

## Before the meeting (the day before)

1. Make sure `.env` has the API key.
2. Run `npm run golden`. This creates `server/results/demo-report.html` and also puts 10 answers in the library.
3. Optional: run `npm run seed` so the library already has common questions (it takes a while).
4. **Read the report yourself first.** Pick the 2–3 questions where the JOD answer is clearly better. Note any weak answers so you aren't surprised.
5. Run `npm run build`, then `npm start`, and open three browser tabs: the report, the assistant (http://localhost:3000), and the library (http://localhost:3000/library).

## In the meeting

### 1. The problem (30 seconds)
> "Teachers say ChatGPT gives generic activities. JOD wants answers grounded in their own curriculum and pedagogies, like Process Drama and Mantle of the Expert. This MVP answers using JOD's library and JOD's approach."

### 2. How it works (1 minute)
```
Teacher question → saved answer in the JOD library?  yes → serve it
                 → no: search JOD's books → Claude with JOD's approach → save the answer
```
> "The knowledge comes from the reference PDFs you shared, plus the JOD Orientation curriculum. Some were scanned images, so I added OCR to read them."

### 3. Generic vs JOD side by side (3–4 minutes): the report
- Top of the report: 10 questions answered, off-topic refused, which library sources were used.
- Scroll to your best 2–3 examples. Point out:
  - The JOD answer **names the pedagogy and conventions** (Process Drama, teacher-in-role, hot-seating…).
  - It **links to a life skill**, like the JOD lesson formula.
  - It **fits a real class** (timings, steps), and it's shorter and more practical.
  - It **cites the library** ([S1], [S2] → book and page).

### 4. Live demo (3 minutes): the assistant
1. Ask: *"I need a quick activity based drama session plan focusing on facial expression."* with level **Curious**, 25 students, 30 minutes. You get a new answer.
2. Click **Another idea**: a different approach appears above the first one.
3. Ask the **same question again**: it now comes back instantly with the badge **From the JOD answer library**.
4. Click 👍, add a comment and press **Send**.
5. Ask *"What's the best pizza place near me?"*: it refuses politely.

### 5. The answer library (1 minute)
- Open the **Library** page: every answer, with its level, 👍/👎, teacher comments and reuse count.
> "JOD can review answers here and remove weak ones. Answers that get more 👎 than 👍 stop being reused automatically. The library grows from real teacher questions, which is FR5 in the requirement doc."

### 6. Next steps and questions for you (1–2 minutes)
- **Done (MVP):** Q&A, JOD approach, library search, off-topic refusal, feedback, answer library.
- **Need decisions:**
  1. Copyright OK for the purchased books? (§9.1)
  2. Who writes "ideal answers" for the 10 questions so we can judge quality? (§9.2)
  3. How will pilot teachers use it: standalone web app, or inside the JOD app? Do we need login? (§9.7, §9.8)
  4. Sources for voice modulation and monologues: the library has none yet (§9.6)

## If something goes wrong
- **App won't start:** check that `.env` exists and the key is correct.
- **An answer is weak:** say so honestly, e.g. "voice modulation needs a voice/speech source from JOD." Managers trust honest gaps more than polished hiding.
- **Internet fails:** the report still opens from the file; only the live assistant needs internet.
