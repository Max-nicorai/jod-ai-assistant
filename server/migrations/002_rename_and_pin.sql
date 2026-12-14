-- Rename and pin conversations in the history panel.
--   title:     the teacher's own name for the conversation (NULL = show the first question, as before)
--   pinned_at: when it was pinned (NULL = not pinned). Pinned conversations are listed first, the most
--              recently pinned on top. Pinning or renaming doesn't change updated_at, so a conversation
--              keeps its place under "Today", "Yesterday"… when it's unpinned again.
ALTER TABLE threads ADD COLUMN title text;
ALTER TABLE threads ADD COLUMN pinned_at timestamptz;
