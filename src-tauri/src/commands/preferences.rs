use crate::db::Db;
use rusqlite::{params, Connection, OptionalExtension};
use tauri::State;

pub(crate) fn get_preference_with(conn: &Connection, key: &str) -> Result<Option<String>, String> {
    conn.query_row(
        "SELECT value FROM preferences WHERE key = ?1",
        params![key],
        |row| row.get(0),
    )
    .optional()
    .map_err(|error| format!("Cannot read preference {key}: {error}"))
}

pub(crate) fn set_preference_with(
    conn: &Connection,
    key: &str,
    value: &str,
) -> Result<(), String> {
    conn.execute(
        "INSERT INTO preferences (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )
    .map_err(|error| format!("Cannot save preference {key}: {error}"))?;
    Ok(())
}

fn lock<'a>(db: &'a State<'_, Db>) -> Result<std::sync::MutexGuard<'a, Connection>, String> {
    db.0.lock()
        .map_err(|_| "Database lock is poisoned".to_string())
}

#[tauri::command]
pub fn get_preference(db: State<'_, Db>, key: String) -> Result<Option<String>, String> {
    get_preference_with(&*lock(&db)?, &key)
}

#[tauri::command]
pub fn set_preference(db: State<'_, Db>, key: String, value: String) -> Result<(), String> {
    set_preference_with(&*lock(&db)?, &key, &value)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_in_memory;

    #[test]
    fn preferences_round_trip_and_overwrite() {
        let conn = open_in_memory().unwrap();
        assert_eq!(get_preference_with(&conn, "theme").unwrap(), None);
        set_preference_with(&conn, "theme", "\"dark\"").unwrap();
        assert_eq!(
            get_preference_with(&conn, "theme").unwrap().as_deref(),
            Some("\"dark\"")
        );
        set_preference_with(&conn, "theme", "\"sepia\"").unwrap();
        assert_eq!(
            get_preference_with(&conn, "theme").unwrap().as_deref(),
            Some("\"sepia\"")
        );
        set_preference_with(&conn, "fontSize", "24").unwrap();
        assert_eq!(
            get_preference_with(&conn, "fontSize").unwrap().as_deref(),
            Some("24")
        );
    }
}
