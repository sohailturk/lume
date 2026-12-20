pub mod migrations;

use rusqlite::Connection;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::Manager;

/// Managed state: one SQLite connection shared by all commands.
pub struct Db(pub Mutex<Connection>);

/// Opens (and creates when missing) the Lume database at `path` and applies
/// pending migrations.
pub fn open(path: &Path) -> Result<Connection, String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|error| format!("Cannot create database directory: {error}"))?;
    }
    let mut conn = Connection::open(path)
        .map_err(|error| format!("Cannot open database {}: {error}", path.display()))?;
    configure(&conn)?;
    migrate(&mut conn)?;
    Ok(conn)
}

fn configure(conn: &Connection) -> Result<(), String> {
    conn.execute_batch("PRAGMA foreign_keys = ON;")
        .map_err(|error| format!("Cannot configure database: {error}"))
}

/// Applies every migration newer than `PRAGMA user_version`, each inside a
/// transaction together with the version bump.
pub fn migrate(conn: &mut Connection) -> Result<(), String> {
    let current: i32 = conn
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|error| format!("Cannot read database version: {error}"))?;
    if current > migrations::LATEST_VERSION {
        return Err(format!(
            "Database version {current} is newer than this app supports ({})",
            migrations::LATEST_VERSION
        ));
    }
    for index in current..migrations::LATEST_VERSION {
        let sql = migrations::MIGRATIONS[index as usize];
        let tx = conn
            .transaction()
            .map_err(|error| format!("Cannot start migration transaction: {error}"))?;
        tx.execute_batch(sql)
            .map_err(|error| format!("Migration {} failed: {error}", index + 1))?;
        tx.pragma_update(None, "user_version", index + 1)
            .map_err(|error| format!("Cannot update database version: {error}"))?;
        tx.commit()
            .map_err(|error| format!("Cannot commit migration {}: {error}", index + 1))?;
    }
    Ok(())
}

/// App data directory. `LUME_DATA_DIR` overrides the default location so tests
/// and scripts can use an isolated directory.
pub fn data_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Some(dir) = std::env::var_os("LUME_DATA_DIR") {
        if !dir.is_empty() {
            return Ok(PathBuf::from(dir));
        }
    }
    app.path()
        .app_data_dir()
        .map_err(|error| format!("Cannot resolve app data directory: {error}"))
}

pub fn covers_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("covers")
}

#[cfg(test)]
pub fn open_in_memory() -> Result<Connection, String> {
    let mut conn = Connection::open_in_memory()
        .map_err(|error| format!("Cannot open in-memory database: {error}"))?;
    configure(&conn)?;
    migrate(&mut conn)?;
    Ok(conn)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn user_version(conn: &Connection) -> i32 {
        conn.query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap()
    }

    #[test]
    fn migration_1_creates_books_progress_and_preferences_tables() {
        let conn = open_in_memory().unwrap();
        assert_eq!(user_version(&conn), migrations::LATEST_VERSION);
        assert_eq!(user_version(&conn), 3);
        let mut stmt = conn
            .prepare(
                "SELECT name FROM sqlite_master
                 WHERE type = 'table'
                   AND name IN ('annotations', 'books', 'preferences', 'reading_progress')
                 ORDER BY name",
            )
            .unwrap();
        let tables: Vec<String> = stmt
            .query_map([], |row| row.get(0))
            .unwrap()
            .map(|row| row.unwrap())
            .collect();
        assert_eq!(
            tables,
            vec!["annotations", "books", "preferences", "reading_progress"]
        );
        let mut fts_stmt = conn
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('books_fts', 'annotations_fts') ORDER BY name")
            .unwrap();
        let fts_tables: Vec<String> = fts_stmt
            .query_map([], |row| row.get(0))
            .unwrap()
            .map(|row| row.unwrap())
            .collect();
        assert_eq!(fts_tables, vec!["annotations_fts", "books_fts"]);
    }

    #[test]
    fn migration_2_preserves_existing_books_progress_and_preferences() {
        let mut conn = Connection::open_in_memory().unwrap();
        configure(&conn).unwrap();
        // Simulate a Stage 4 database at schema version 1 with real rows.
        conn.execute_batch(migrations::MIGRATION_1).unwrap();
        conn.pragma_update(None, "user_version", 1).unwrap();
        conn.execute(
            "INSERT INTO books (id, title, author, file_path, format, cover_path, added_at, last_opened_at)
             VALUES ('book-1', 'Sample', 'Author', 'C:/books/sample.epub', 'epub', NULL, '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO reading_progress (book_id, cfi, anchor, offset, quote, scroll_percent, updated_at)
             VALUES ('book-1', 'epubcfi(/6/2!/4/2)', NULL, NULL, NULL, 0.42, '2026-01-02T00:00:00.000Z')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO preferences (key, value) VALUES ('theme', '\"dark\"')",
            [],
        )
        .unwrap();

        migrate(&mut conn).unwrap();

        assert_eq!(user_version(&conn), 3);
        let title: String = conn
            .query_row("SELECT title FROM books WHERE id = 'book-1'", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(title, "Sample");
        let cfi: String = conn
            .query_row(
                "SELECT cfi FROM reading_progress WHERE book_id = 'book-1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(cfi, "epubcfi(/6/2!/4/2)");
        let theme: String = conn
            .query_row("SELECT value FROM preferences WHERE key = 'theme'", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(theme, "\"dark\"");

        // The new annotations table exists and cascades with its book.
        conn.execute(
            "INSERT INTO annotations (id, book_id, anchor, selected_text, note, color, created_at)
             VALUES ('a-1', 'book-1', 'epubcfi(/6/2!/4/2)', 'Sample text', 'note', 'yellow', '2026-01-03T00:00:00.000Z')",
            [],
        )
        .unwrap();
        let orphan = conn.execute(
            "INSERT INTO annotations (id, book_id, anchor, selected_text, note, color, created_at)
             VALUES ('a-2', 'missing-book', 'cfi', 'text', '', 'yellow', '2026-01-03T00:00:00.000Z')",
            [],
        );
        assert!(orphan.is_err(), "annotations require an existing book row");
        conn.execute("DELETE FROM books WHERE id = 'book-1'", []).unwrap();
        let remaining: i64 = conn
            .query_row("SELECT COUNT(*) FROM annotations", [], |row| row.get(0))
            .unwrap();
        assert_eq!(remaining, 0, "deleting a book must cascade to annotations");
    }

    #[test]
    fn migration_3_backfills_fts_for_existing_books_and_annotations() {
        let mut conn = Connection::open_in_memory().unwrap();
        configure(&conn).unwrap();
        // Simulate a Stage 5 database at schema version 2 with existing data.
        conn.execute_batch(migrations::MIGRATION_1).unwrap();
        conn.execute_batch(migrations::MIGRATION_2).unwrap();
        conn.pragma_update(None, "user_version", 2).unwrap();
        conn.execute(
            "INSERT INTO books (id, title, author, file_path, format, cover_path, added_at, last_opened_at)
             VALUES ('book-1', 'Porter Fixtures', 'Ada Author', 'C:/books/porter.epub', 'epub', NULL, '2026-01-01T00:00:00.000Z', NULL)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO annotations (id, book_id, anchor, selected_text, note, color, created_at)
             VALUES ('ann-1', 'book-1', 'epubcfi(/6/2!/4/2)', 'Highlighted phrase', 'searchable annotation note', 'blue', '2026-01-02T00:00:00.000Z')",
            [],
        )
        .unwrap();

        migrate(&mut conn).unwrap();

        assert_eq!(user_version(&conn), 3);
        let book_hits: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM books_fts WHERE books_fts MATCH ?1",
                ["\"porter\"*"],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(book_hits, 1, "existing books are indexed after Migration 3");
        let annotation_hits: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM annotations_fts WHERE annotations_fts MATCH ?1",
                ["\"searchable\"*"],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(annotation_hits, 1, "existing annotations are indexed after Migration 3");
        let stored_id: String = conn
            .query_row(
                "SELECT annotation_id FROM annotations_fts WHERE annotations_fts MATCH ?1",
                ["\"searchable\"*"],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(stored_id, "ann-1");
    }

    #[test]
    fn migrate_is_idempotent_and_rejects_newer_versions() {
        let mut conn = open_in_memory().unwrap();
        migrate(&mut conn).unwrap();
        assert_eq!(user_version(&conn), 3);
        conn.pragma_update(None, "user_version", 99).unwrap();
        let error = migrate(&mut conn).unwrap_err();
        assert!(error.contains("newer than this app supports"), "{error}");
    }

    #[test]
    fn format_check_constraint_and_foreign_keys_cascade() {
        let conn = open_in_memory().unwrap();
        let bad = conn.execute(
            "INSERT INTO books (id, title, file_path, format, added_at) VALUES ('a', 't', 'p', 'pdf', 'now')",
            [],
        );
        assert!(bad.is_err(), "format check must reject unknown formats");

        conn.execute(
            "INSERT INTO books (id, title, file_path, format, added_at) VALUES ('b', 't', 'p', 'epub', 'now')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO reading_progress (book_id, cfi, updated_at) VALUES ('b', 'cfi', 'now')",
            [],
        )
        .unwrap();
        let orphan = conn.execute(
            "INSERT INTO reading_progress (book_id, cfi, updated_at) VALUES ('zzz', 'cfi', 'now')",
            [],
        );
        assert!(orphan.is_err(), "progress requires an existing book row");

        conn.execute("DELETE FROM books WHERE id = 'b'", []).unwrap();
        let progress: i64 = conn
            .query_row("SELECT COUNT(*) FROM reading_progress", [], |row| row.get(0))
            .unwrap();
        assert_eq!(progress, 0, "deleting a book must cascade to progress");
    }

    #[test]
    fn opening_a_file_creates_and_migrates_it_once() {
        let dir = std::env::temp_dir().join(format!("lume-db-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = dir.join("lume.db");
        {
            let conn = open(&path).unwrap();
            assert_eq!(user_version(&conn), 3);
        }
        let conn = open(&path).unwrap();
        assert_eq!(user_version(&conn), 3);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
