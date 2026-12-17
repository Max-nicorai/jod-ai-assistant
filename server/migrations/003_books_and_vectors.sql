-- The book library moves into the database: the list of books (was data/documents.json), their excerpts
-- (was data/chunks.json) and the meaning-search vectors (was data/vectors/, LanceDB). The PDFs themselves
-- stay files in server/sources/, like teachers' attached files stay in server/uploads/.
-- Copy the old files in once with `npm run import-json`; the vectors are made again automatically.

-- pgvector: a column type for embeddings and the <=> operator (cosine distance) to search them.
-- Included in the Docker image (pgvector/pgvector) and offered by most PostgreSQL hosts.
CREATE EXTENSION IF NOT EXISTS vector;

-- BOOKS: one row per PDF in sources/ or sources/removed/. See documents.js.
CREATE TABLE documents (
  file        text PRIMARY KEY,              -- the PDF's file name
  pages       int,
  text_pages  int,                           -- pages that had text (or readable OCR text)
  added_at    timestamptz,                   -- null: there before the Documents page existed
  indexed_at  timestamptz,                   -- null: not read yet (or being read again)
  removed_at  timestamptz                    -- set while it's in sources/removed/
);

-- EXCERPTS: the ~1,200-character pieces the search finds and Claude reads. See knowledge.js.
CREATE TABLE chunks (
  key              text PRIMARY KEY,         -- hash of source + page + text (chunkKey): the same excerpt always has the same key
  position         int  NOT NULL,            -- order in the library
  source           text NOT NULL,            -- the book's title (or "JOD class update · …")
  page             int,
  kind             text NOT NULL DEFAULT 'book', -- book | class-update
  level            text,                     -- JOD level, for class updates
  text             text NOT NULL,
  embedding        vector,                   -- its meaning (null until embedded). No fixed size: it depends on the model
  embedding_model  text                      -- the model that made it: vectors of two models are never compared
);
CREATE INDEX chunks_by_source ON chunks (source);

-- SAVED QUESTIONS' vectors (the answer library matches new questions by meaning). See library.js.
ALTER TABLE library_entries
  ADD COLUMN question_embedding vector,
  ADD COLUMN embedding_model text;

-- No vector index (HNSW) on purpose: with a few thousand rows an exact search takes a few milliseconds.
-- Add one only if the library grows past ~100,000 excerpts (it needs a fixed vector size, e.g. vector(384)).
