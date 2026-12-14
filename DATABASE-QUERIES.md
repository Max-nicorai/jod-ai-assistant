# Database cheat sheet: getting answers from the JOD database

Copy a query, paste it, press Enter. Every query here only **reads**: it never changes anything.

## 1. Open the database

1. Docker Desktop must be open (the `jod-db` container has a green dot). If not: `npm run db:up`
2. In a terminal in the `jod-ai-assistant` folder (a **second** terminal if the app is running in the first):
   ```
   npm run db:psql
   ```
3. You'll see `jod=#`. Type this first, so times show in Indian time:
   ```sql
   set timezone = 'Asia/Kolkata';
   ```

| Key / command | What it does |
|---|---|
| `;` at the end | runs the query (without it, psql waits for more) |
| `q` | leaves a long result (when you see `:` or `(END)` at the bottom) |
| `\dt` | lists the tables |
| `\d threads` | shows the columns of a table (here: threads) |
| `\x` | switches to one-field-per-line view (good for long answers); `\x` again switches back |
| `\q` | leaves the database |
| Ctrl+C | cancels a query you're typing |

## 2. The tables (what is where)

| Table | One row = | Useful columns |
|---|---|---|
| `threads` | one conversation (the first question) | `question`, `details` (age, class size, minutes, goal), `created_at` |
| `answers` | one answer in a conversation | `thread_id` (which conversation), `position` (0 = first), `follow_up`, `answer`, `from_library`, `off_topic` |
| `answer_edits` | one "change this part" edit | `instruction`, `before_text`, `after_text`, `created_at` |
| `library_entries` | one saved answer that can be reused | `question`, `answer`, `served` (times reused), `up` / `down` (👍/👎) |
| `uploads` | one attached file (the file itself is in `server/uploads/`) | `name`, `kind`, `size`, `pages`, `uploaded_at` |
| `requests` | one request to the app (the cost log) | `kind` (ask / library / follow-up / revise), `input_tokens`, `output_tokens`, `created_at` |

## 3. The pattern behind every query

```sql
select  <which columns>          -- what to show (* = all columns)
from    <which table>
where   <which rows>             -- optional: a filter
order by <column> desc           -- optional: sort (desc = newest/biggest first)
limit   10;                      -- optional: how many rows
```

- Text goes in single quotes: `'voice'`. `ilike '%voice%'` means "contains voice" (any capitals).
- `count(*)` counts rows; `sum(x)` adds them up; `group by` makes one line per group.
- `left(answer, 100)` shows only the first 100 characters of a long text.

## 4. Ready-made queries for common questions

**How many questions were asked today?**
```sql
select count(*) from threads where created_at::date = current_date;
```

**Questions per day, last 7 days**
```sql
select created_at::date as day, count(*) as questions from threads where created_at > now() - interval '7 days' group by day order by day;
```

**The 10 newest questions**
```sql
select question, created_at from threads order by created_at desc limit 10;
```

**Find questions about a topic** (change `voice` to any word)
```sql
select question, created_at from threads where question ilike '%voice%' order by created_at desc;
```

**Read the answers to a question** (change the words in quotes; type `\x` first for easier reading)
```sql
select a.position, a.follow_up, a.answer from answers a join threads t on t.id = a.thread_id where t.question ilike '%voice modulation%' order by t.created_at desc, a.position limit 3;
```

**Everything in one view: each conversation with its answers, reuse and edits** (a join of 3 tables)
```sql
select t.created_at::timestamp(0) as asked_at, left(t.question, 40) as question, a.position as answer_no, coalesce(left(a.follow_up, 25), '') as follow_up, a.from_library as reused, left(replace(a.answer, E'\n', ' '), 50) as answer_start, (select count(*) from answer_edits e where e.answer_id = a.id) as edits from threads t join answers a on a.thread_id = t.id order by t.created_at desc, a.position limit 20;
```

**Totals of every table**
```sql
select 'threads' as data, count(*) from threads union all select 'answers', count(*) from answers union all select 'answer_edits', count(*) from answer_edits union all select 'library_entries', count(*) from library_entries union all select 'uploads', count(*) from uploads union all select 'requests', count(*) from requests;
```

**All follow-up questions teachers asked**
```sql
select follow_up, created_at from answers where follow_up is not null order by created_at desc limit 20;
```

**AI usage by type (tokens = what we pay for)**
```sql
select kind, count(*) as requests, sum(input_tokens) as tokens_in, sum(output_tokens) as tokens_out from requests group by kind order by requests desc;
```
`library` rows have no tokens: those answers were reused, so they cost nothing.

**AI usage per day**
```sql
select created_at::date as day, count(*) as requests, sum(input_tokens) as tokens_in, sum(output_tokens) as tokens_out from requests group by day order by day desc limit 7;
```

**How many answers came from the library (free) vs the AI?** (`t` = library, `f` = AI)
```sql
select from_library, count(*) from answers group by from_library;
```

**Most reused saved answers**
```sql
select left(question, 60) as question, served, up, down from library_entries order by served desc limit 10;
```

**Answers teachers didn't like (👎) and their comments**
```sql
select question, down, comments from library_entries where down > 0;
```

**Off-topic questions (not about drama teaching)**
```sql
select question, created_at from threads t where exists (select 1 from answers a where a.thread_id = t.id and a.off_topic) order by created_at desc limit 10;
```

**"Change this part" requests**
```sql
select instruction, created_at from answer_edits order by created_at desc limit 10;
```

**Files teachers attached**
```sql
select name, kind, round(size / 1024.0 / 1024, 1) as mb, uploaded_at from uploads order by uploaded_at desc limit 10;
```

**How many different browsers have used it**
```sql
select count(distinct client_id) as browsers from threads;
```

## 5. Safety

- Only run `select` queries. **Never** run `delete`, `update`, `drop`, `truncate` or `alter` unless you're sure: they change or destroy data and there's no undo.
- Times in the database are stored in UTC (`+00`). India is UTC +5:30. `set timezone = 'Asia/Kolkata';` converts them for you.
