//! Schema versions for Lume's SQLite database.
//!
//! Each entry is applied in order. The database's `PRAGMA user_version` stores
//! how many entries have been applied, so a migration never runs twice.

pub const MIGRATION_1: &str = r#"
CREATE TABLE books (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT '',
  file_path TEXT NOT NULL,
  format TEXT NOT NULL CHECK (format IN ('epub','md')),
  cover_path TEXT,
  added_at TEXT NOT NULL,
  last_opened_at TEXT
);
CREATE TABLE reading_progress (
  book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
  cfi TEXT,
  anchor TEXT,
  offset INTEGER,
  quote TEXT,
  scroll_percent REAL NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
CREATE TABLE preferences (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
"#;

pub const MIGRATION_2: &str = r#"
CREATE TABLE annotations (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  anchor TEXT NOT NULL,
  selected_text TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT 'yellow',
  created_at TEXT NOT NULL
);
"#;

pub const MIGRATION_3: &str = r#"
CREATE VIRTUAL TABLE books_fts USING fts5(
  title, author, book_id UNINDEXED, tokenize = 'porter'
);
CREATE VIRTUAL TABLE annotations_fts USING fts5(
  selected_text, note, annotation_id UNINDEXED, book_id UNINDEXED, tokenize = 'porter'
);
INSERT INTO books_fts (title, author, book_id)
  SELECT title, author, id FROM books;
INSERT INTO annotations_fts (selected_text, note, annotation_id, book_id)
  SELECT selected_text, note, id, book_id FROM annotations;
"#;

pub const MIGRATIONS: &[&str] = &[MIGRATION_1, MIGRATION_2, MIGRATION_3];

/// Number of schema versions defined. Equals `PRAGMA user_version` after
/// `migrate()` completes.
pub const LATEST_VERSION: i32 = MIGRATIONS.len() as i32;
