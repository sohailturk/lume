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

/// Path of the automatic backup taken before Migration 4 rebuilds `books`.
pub fn pre_migration_4_backup_path(db_path: &Path) -> PathBuf {
    let mut name = db_path.as_os_str().to_os_string();
    name.push(".pre-migration-4.bak");
    PathBuf::from(name)
}

/// Returns the file backing the `main` database, or `None` for in-memory
/// databases (whose `PRAGMA database_list` file entry is empty).
fn main_database_path(conn: &Connection) -> Result<Option<PathBuf>, String> {
    let mut stmt = conn
        .prepare("PRAGMA database_list")
        .map_err(|error| format!("Cannot inspect database files: {error}"))?;
    let mut rows = stmt
        .query([])
        .map_err(|error| format!("Cannot inspect database files: {error}"))?;
    while let Some(row) = rows
        .next()
        .map_err(|error| format!("Cannot inspect database files: {error}"))?
    {
        let name: String = row
            .get(1)
            .map_err(|error| format!("Cannot inspect database files: {error}"))?;
        if name == "main" {
            let file: String = row
                .get(2)
                .map_err(|error| format!("Cannot inspect database files: {error}"))?;
            return Ok(if file.is_empty() {
                None
            } else {
                Some(PathBuf::from(file))
            });
        }
    }
    Ok(None)
}

fn backup_before_migration_4(conn: &Connection) -> Result<Option<PathBuf>, String> {
    let Some(db_path) = main_database_path(conn)? else {
        // In-memory databases are skipped; there is no file to back up.
        return Ok(None);
    };
    let backup_path = pre_migration_4_backup_path(&db_path);
    std::fs::copy(&db_path, &backup_path).map_err(|error| {
        format!(
            "Cannot back up database {} to {}: {error}",
            db_path.display(),
            backup_path.display()
        )
    })?;
    Ok(Some(backup_path))
}

fn ensure_foreign_keys_clean(conn: &Connection) -> Result<(), String> {
    let mut stmt = conn
        .prepare("PRAGMA foreign_key_check")
        .map_err(|error| format!("Cannot run PRAGMA foreign_key_check: {error}"))?;
    let rows = stmt
        .query_map([], |row| {
            let table: String = row.get(0)?;
            let rowid: Option<i64> = row.get(1)?;
            let parent: String = row.get(2)?;
            let fkid: i64 = row.get(3)?;
            Ok(format!(
                "{table} rowid {rowid:?} references {parent} (fk {fkid})"
            ))
        })
        .map_err(|error| format!("Cannot run PRAGMA foreign_key_check: {error}"))?;
    let mut violations = Vec::new();
    for row in rows {
        violations.push(
            row.map_err(|error| format!("Cannot read PRAGMA foreign_key_check: {error}"))?,
        );
    }
    if violations.is_empty() {
        Ok(())
    } else {
        Err(format!(
            "PRAGMA foreign_key_check failed: {}",
            violations.join("; ")
        ))
    }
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
        let version = index + 1;
        let sql = migrations::MIGRATIONS[index as usize];
        let rebuilds_books = version == 4;
        if rebuilds_books {
            // Order matters: back up the pre-migration file first, then turn
            // foreign keys off outside the transaction so DROP TABLE books
            // cannot cascade-delete progress/annotations rows.
            backup_before_migration_4(conn)?;
            conn.execute_batch("PRAGMA foreign_keys = OFF;")
                .map_err(|error| format!("Cannot disable foreign keys: {error}"))?;
            let foreign_keys: i32 = conn
                .query_row("PRAGMA foreign_keys", [], |row| row.get(0))
                .map_err(|error| format!("Cannot verify foreign keys are off: {error}"))?;
            if foreign_keys != 0 {
                return Err("Foreign keys are still enabled for Migration 4".to_string());
            }
        }
        let apply_result = (|| -> Result<(), String> {
            let tx = conn
                .transaction()
                .map_err(|error| format!("Cannot start migration transaction: {error}"))?;
            tx.execute_batch(sql)
                .map_err(|error| format!("Migration {version} failed: {error}"))?;
            if rebuilds_books {
                ensure_foreign_keys_clean(&tx)?;
            }
            tx.pragma_update(None, "user_version", version)
                .map_err(|error| format!("Cannot update database version: {error}"))?;
            tx.commit()
                .map_err(|error| format!("Cannot commit migration {version}: {error}"))?;
            Ok(())
        })();
        if rebuilds_books {
            let enable_result = conn
                .execute_batch("PRAGMA foreign_keys = ON;")
                .map_err(|error| format!("Cannot re-enable foreign keys: {error}"));
            let mut result = apply_result.and(enable_result);
            if result.is_ok() {
                // Run the integrity check again after the transaction commits
                // and foreign keys are back on.
                result = ensure_foreign_keys_clean(conn);
            }
            result?;
        } else {
            apply_result?;
        }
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
        assert_eq!(user_version(&conn), 4);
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

        assert_eq!(user_version(&conn), 4);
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

        assert_eq!(user_version(&conn), 4);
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
        assert_eq!(user_version(&conn), 4);
        conn.pragma_update(None, "user_version", 99).unwrap();
        let error = migrate(&mut conn).unwrap_err();
        assert!(error.contains("newer than this app supports"), "{error}");
    }

    #[test]
    fn migration_4_removes_format_check_and_foreign_keys_cascade() {
        let conn = open_in_memory().unwrap();
        let schema: String = conn
            .query_row(
                "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'books'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert!(
            !schema.to_uppercase().contains("CHECK"),
            "Migration 4 must remove the format CHECK constraint: {schema}"
        );
        for format in ["epub", "md", "mobi", "azw3", "fb2", "cbz", "txt"] {
            conn.execute(
                "INSERT INTO books (id, title, file_path, format, added_at) VALUES (?1, 't', ?2, ?3, 'now')",
                rusqlite::params![format, format!("p.{format}"), format],
            )
            .unwrap();
        }
        // The constraint is gone at the schema level; the application command
        // still validates formats before writing.
        conn.execute(
            "INSERT INTO books (id, title, file_path, format, added_at) VALUES ('schema-open', 't', 'p', 'pdf', 'now')",
            [],
        )
        .unwrap();

        conn.execute(
            "INSERT INTO reading_progress (book_id, cfi, updated_at) VALUES ('epub', 'cfi', 'now')",
            [],
        )
        .unwrap();
        let orphan = conn.execute(
            "INSERT INTO reading_progress (book_id, cfi, updated_at) VALUES ('zzz', 'cfi', 'now')",
            [],
        );
        assert!(orphan.is_err(), "progress requires an existing book row");

        conn.execute("DELETE FROM books WHERE id = 'epub'", []).unwrap();
        let progress: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM reading_progress WHERE book_id = 'epub'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(progress, 0, "deleting a book must cascade to progress");
    }

    #[test]
    fn backup_is_skipped_for_in_memory_databases() {
        let conn = open_in_memory().unwrap();
        assert_eq!(user_version(&conn), 4);
        assert!(
            main_database_path(&conn).unwrap().is_none(),
            "in-memory databases have no file path to back up"
        );
        assert_eq!(backup_before_migration_4(&conn).unwrap(), None);
    }

    #[test]
    fn migration_4_backs_up_rebuilds_and_preserves_all_data_and_fts() {
        let dir = std::env::temp_dir().join(format!(
            "lume-db-migration4-test-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("lume.db");
        {
            // Simulate a real Stage 6 (schema version 3) database on disk.
            let conn = Connection::open(&path).unwrap();
            configure(&conn).unwrap();
            conn.execute_batch(migrations::MIGRATION_1).unwrap();
            conn.execute_batch(migrations::MIGRATION_2).unwrap();
            conn.execute(
                "INSERT INTO books (id, title, author, file_path, format, cover_path, added_at, last_opened_at)
                 VALUES ('book-1', 'Porter Fixtures', 'Ada Author', 'C:/books/porter.epub', 'epub', 'C:/covers/c.png', '2026-01-01T00:00:00.000Z', '2026-01-05T00:00:00.000Z')",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO books (id, title, author, file_path, format, cover_path, added_at, last_opened_at)
                 VALUES ('book-2', 'Markdown Notes', '', 'C:/books/notes.md', 'md', NULL, '2026-01-02T00:00:00.000Z', NULL)",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO reading_progress (book_id, cfi, anchor, offset, quote, scroll_percent, updated_at)
                 VALUES ('book-1', 'epubcfi(/6/2!/4/2)', NULL, NULL, NULL, 0.42, '2026-01-03T00:00:00.000Z')",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO reading_progress (book_id, cfi, anchor, offset, quote, scroll_percent, updated_at)
                 VALUES ('book-2', NULL, 'heading', 12, '{\"exact\":\"Notes\"}', 0.75, '2026-01-03T00:00:00.000Z')",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO annotations (id, book_id, anchor, selected_text, note, color, created_at)
                 VALUES ('ann-1', 'book-1', 'epubcfi(/6/2!/4/6)', 'Highlighted phrase', 'searchable annotation note', 'blue', '2026-01-04T00:00:00.000Z')",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO preferences (key, value) VALUES ('theme', '\"dark\"')",
                [],
            )
            .unwrap();
            conn.execute_batch(migrations::MIGRATION_3).unwrap();
            conn.pragma_update(None, "user_version", 3).unwrap();
        }

        let backup_path = pre_migration_4_backup_path(&path);
        assert!(
            !backup_path.exists(),
            "backup should only be created by the migration"
        );
        let conn = open(&path).unwrap();
        assert_eq!(user_version(&conn), 4);
        assert!(backup_path.is_file(), "Migration 4 must back up the file first");

        // The backup is the untouched pre-migration v3 database.
        let backup = Connection::open(&backup_path).unwrap();
        let backup_version: i32 = backup
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap();
        assert_eq!(backup_version, 3);
        let backup_schema: String = backup
            .query_row(
                "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'books'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert!(backup_schema.contains("CHECK"), "{backup_schema}");
        let backup_books: i64 = backup
            .query_row("SELECT COUNT(*) FROM books", [], |row| row.get(0))
            .unwrap();
        assert_eq!(backup_books, 2);
        drop(backup);

        // The migrated schema has no CHECK and foreign keys are back on.
        let schema: String = conn
            .query_row(
                "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'books'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert!(!schema.to_uppercase().contains("CHECK"), "{schema}");
        let foreign_keys: i32 = conn
            .query_row("PRAGMA foreign_keys", [], |row| row.get(0))
            .unwrap();
        assert_eq!(foreign_keys, 1, "foreign keys must be re-enabled");
        ensure_foreign_keys_clean(&conn).unwrap();

        // Books, progress, annotations, preferences and FTS rows survive.
        let books: Vec<(String, String, String, Option<String>, Option<String>)> = conn
            .prepare("SELECT id, title, author, cover_path, last_opened_at FROM books ORDER BY id")
            .unwrap()
            .query_map([], |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                ))
            })
            .unwrap()
            .map(|row| row.unwrap())
            .collect();
        assert_eq!(books.len(), 2);
        assert_eq!(
            books[0],
            (
                "book-1".to_string(),
                "Porter Fixtures".to_string(),
                "Ada Author".to_string(),
                Some("C:/covers/c.png".to_string()),
                Some("2026-01-05T00:00:00.000Z".to_string())
            )
        );
        assert_eq!(books[1].0, "book-2");
        assert_eq!(books[1].1, "Markdown Notes");
        let progress_rows: i64 = conn
            .query_row("SELECT COUNT(*) FROM reading_progress", [], |row| row.get(0))
            .unwrap();
        assert_eq!(progress_rows, 2);
        let progress_cfi: String = conn
            .query_row(
                "SELECT cfi FROM reading_progress WHERE book_id = 'book-1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(progress_cfi, "epubcfi(/6/2!/4/2)");
        let progress_anchor: String = conn
            .query_row(
                "SELECT anchor FROM reading_progress WHERE book_id = 'book-2'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(progress_anchor, "heading");
        let annotations: i64 = conn
            .query_row("SELECT COUNT(*) FROM annotations", [], |row| row.get(0))
            .unwrap();
        assert_eq!(annotations, 1);
        let theme: String = conn
            .query_row("SELECT value FROM preferences WHERE key = 'theme'", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(theme, "\"dark\"");
        let book_hits: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM books_fts WHERE books_fts MATCH ?1",
                ["\"porter\"*"],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(book_hits, 1, "books FTS rows survive Migration 4");
        let annotation_hits: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM annotations_fts WHERE annotations_fts MATCH ?1",
                ["\"searchable\"*"],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(annotation_hits, 1, "annotation FTS rows survive Migration 4");

        // New formats can now be stored, and child foreign keys still cascade.
        conn.execute(
            "INSERT INTO books (id, title, file_path, format, added_at) VALUES ('book-mobi', 'MOBI', 'C:/books/a.mobi', 'mobi', 'now')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO reading_progress (book_id, cfi, updated_at) VALUES ('book-mobi', 'cfi', 'now')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO annotations (id, book_id, anchor, selected_text, note, color, created_at)
             VALUES ('ann-mobi', 'book-mobi', 'cfi', 'text', '', 'yellow', 'now')",
            [],
        )
        .unwrap();
        let fk: Vec<(String, String, String)> = conn
            .prepare("PRAGMA foreign_key_list(annotations)")
            .unwrap()
            .query_map([], |row| Ok((row.get(2)?, row.get(3)?, row.get(4)?)))
            .unwrap()
            .map(|row| row.unwrap())
            .collect();
        assert!(
            fk.iter()
                .any(|(table, from, to)| table == "books" && from == "book_id" && to == "id"),
            "annotations FK should still reference books(id): {fk:?}"
        );
        conn.execute("DELETE FROM books WHERE id = 'book-mobi'", []).unwrap();
        let remaining_progress: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM reading_progress WHERE book_id = 'book-mobi'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let remaining_annotations: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM annotations WHERE id = 'ann-mobi'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(remaining_progress, 0, "progress cascade must survive Migration 4");
        assert_eq!(remaining_annotations, 0, "annotation cascade must survive Migration 4");
        ensure_foreign_keys_clean(&conn).unwrap();
        drop(conn);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn opening_a_file_creates_and_migrates_it_once() {
        let dir = std::env::temp_dir().join(format!("lume-db-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = dir.join("lume.db");
        {
            let conn = open(&path).unwrap();
            assert_eq!(user_version(&conn), 4);
        }
        let conn = open(&path).unwrap();
        assert_eq!(user_version(&conn), 4);
        assert!(
            pre_migration_4_backup_path(&path).is_file(),
            "file databases get a Migration 4 backup"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
