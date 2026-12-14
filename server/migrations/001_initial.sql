-- The first tables: teachers' history, the answer library, uploaded-file records and the cost log.
-- Ids are text (they are UUIDs, but a wrong id sent by a browser must simply find nothing, not fail).

-- HISTORY: each question a teacher asked (a thread), its answers in order, and the
-- "change this part" edits on an answer (kept so Undo works). See history.js.
CREATE TABLE threads (
  id          text PRIMARY KEY,
  client_id   text NOT NULL,                 -- the browser it belongs to (jod_client cookie)
  question    text NOT NULL,
  details     jsonb NOT NULL DEFAULT '{}',   -- class details: age, classSize, minutes, goal
  files       jsonb NOT NULL DEFAULT '[]',   -- files attached to the first question
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX threads_by_client ON threads (client_id, updated_at DESC);

CREATE TABLE answers (
  id            text PRIMARY KEY,
  thread_id     text NOT NULL REFERENCES threads (id) ON DELETE CASCADE,
  position      int  NOT NULL,               -- 0 = first answer, then "Another idea" and follow-ups
  follow_up     text,                        -- the follow-up question, if this answers one
  files         jsonb NOT NULL DEFAULT '[]', -- files attached to that follow-up
  library_id    text,                        -- the answer library entry it came from or was saved as
  answer        text NOT NULL,
  sources       jsonb NOT NULL DEFAULT '[]',
  off_topic     boolean NOT NULL DEFAULT false,
  from_library  boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  edited_at     timestamptz,
  UNIQUE (thread_id, position)
);

CREATE TABLE answer_edits (
  answer_id      text NOT NULL REFERENCES answers (id) ON DELETE CASCADE,
  seq            int  NOT NULL,              -- 1, 2, 3… in the order they were made (Undo takes the last)
  start_offset   int  NOT NULL,              -- where in the answer the changed part starts
  before_text    text NOT NULL,
  after_text     text NOT NULL,
  instruction    text NOT NULL,
  added_sources  jsonb NOT NULL DEFAULT '[]', -- refs of the sources the change added ([S6]…)
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (answer_id, seq)
);

-- ANSWER LIBRARY: saved answers that are reused for similar questions. See library.js.
CREATE TABLE library_entries (
  id           text PRIMARY KEY,
  question     text NOT NULL,
  details      jsonb NOT NULL DEFAULT '{}',
  details_key  text NOT NULL,                -- answers are only reused for the same class details
  answer       text NOT NULL,
  sources      jsonb NOT NULL DEFAULT '[]',
  model        text,
  origin       text,                         -- "teacher" or "seed"
  files        jsonb NOT NULL DEFAULT '[]',  -- files it was built on (then it's never reused)
  served       int NOT NULL DEFAULT 0,       -- times it was shown from the library
  up           int NOT NULL DEFAULT 0,       -- 👍
  down         int NOT NULL DEFAULT 0,       -- 👎
  comments     jsonb NOT NULL DEFAULT '[]',
  hidden       boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX library_by_details ON library_entries (details_key);

-- UPLOADED FILES: what teachers attached (the files themselves stay in server/uploads/). See files.js.
CREATE TABLE uploads (
  id                    text PRIMARY KEY,
  client_id             text,                -- the browser that uploaded it (only it can open it again)
  name                  text NOT NULL,
  kind                  text NOT NULL,       -- pdf | image | docx | text
  mime                  text NOT NULL,
  size                  int  NOT NULL,
  stored_as             text NOT NULL,       -- file name in server/uploads/
  pages                 int,
  chars                 int,
  preview               text,
  anthropic_file_id     text,                -- the copy on Anthropic's Files API (PDFs)
  anthropic_expires_at  timestamptz,
  uploaded_at           timestamptz NOT NULL DEFAULT now()
);

-- COST LOG: one row per request to the assistant (also those served free from the library),
-- with the tokens used. `entry` keeps the whole record; the columns are there for reports.
CREATE TABLE requests (
  id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at          timestamptz NOT NULL DEFAULT now(),
  kind                text NOT NULL,         -- ask | library | follow-up | revise
  question            text,
  off_topic           boolean,
  input_tokens        int,
  output_tokens       int,
  cache_read_tokens   int,
  cache_write_tokens  int,
  entry               jsonb NOT NULL
);
CREATE INDEX requests_by_time ON requests (created_at);
