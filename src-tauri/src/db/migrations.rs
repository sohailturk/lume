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

pub const MIGRATIONS: &[&str] = &[MIGRATION_1];

/// Number of schema versions defined. Equals `PRAGMA user_version` after
/// `migrate()` completes.
pub const LATEST_VERSION: i32 = MIGRATIONS.len() as i32;
