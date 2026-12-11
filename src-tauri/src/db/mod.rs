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
        assert_eq!(user_version(&conn), 1);
        let mut stmt = conn
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
            .unwrap();
        let tables: Vec<String> = stmt
            .query_map([], |row| row.get(0))
            .unwrap()
            .map(|row| row.unwrap())
            .collect();
        assert_eq!(tables, vec!["books", "preferences", "reading_progress"]);
    }

    #[test]
    fn migrate_is_idempotent_and_rejects_newer_versions() {
        let mut conn = open_in_memory().unwrap();
        migrate(&mut conn).unwrap();
        assert_eq!(user_version(&conn), 1);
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
            assert_eq!(user_version(&conn), 1);
        }
        let conn = open(&path).unwrap();
        assert_eq!(user_version(&conn), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
