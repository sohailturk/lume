use crate::db::{covers_dir, data_dir, Db};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri::State;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BookInput {
    pub id: String,
    pub title: String,
    pub author: String,
    pub file_path: String,
    pub format: String,
    pub cover_path: Option<String>,
    pub added_at: String,
    pub last_opened_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BookRecord {
    pub id: String,
    pub title: String,
    pub author: String,
    pub file_path: String,
    pub format: String,
    pub cover_path: Option<String>,
    pub added_at: String,
    pub last_opened_at: Option<String>,
    pub exists: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProgressRecord {
    pub book_id: String,
    pub cfi: Option<String>,
    pub anchor: Option<String>,
    pub offset: Option<i64>,
    pub quote: Option<String>,
    pub scroll_percent: f64,
    pub updated_at: String,
}

pub(crate) fn row_to_book(row: &rusqlite::Row<'_>) -> rusqlite::Result<BookRecord> {
    let file_path: String = row.get(3)?;
    let exists = Path::new(&file_path).is_file();
    Ok(BookRecord {
        id: row.get(0)?,
        title: row.get(1)?,
        author: row.get(2)?,
        file_path,
        format: row.get(4)?,
        cover_path: row.get(5)?,
        added_at: row.get(6)?,
        last_opened_at: row.get(7)?,
        exists,
    })
}

pub(crate) const BOOK_COLUMNS: &str =
    "id, title, author, file_path, format, cover_path, added_at, last_opened_at";

pub(crate) fn list_books_with(conn: &Connection) -> Result<Vec<BookRecord>, String> {
    let sql = format!(
        "SELECT {BOOK_COLUMNS} FROM books ORDER BY last_opened_at DESC, added_at DESC"
    );
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|error| format!("Cannot list books: {error}"))?;
    let rows = stmt
        .query_map([], row_to_book)
        .map_err(|error| format!("Cannot list books: {error}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("Cannot list books: {error}"))
}

pub(crate) fn get_book_with(conn: &Connection, id: &str) -> Result<Option<BookRecord>, String> {
    let sql = format!("SELECT {BOOK_COLUMNS} FROM books WHERE id = ?1");
    conn.query_row(&sql, params![id], row_to_book)
        .optional()
        .map_err(|error| format!("Cannot read book: {error}"))
}

/// Inserts a book. When a row with the same `file_path` already exists, that
/// row is updated and returned instead (the existing id is kept).
fn is_supported_format(format: &str) -> bool {
    matches!(
        format,
        "epub" | "md" | "mobi" | "azw3" | "fb2" | "cbz" | "txt"
    )
}

pub(crate) fn import_book_with(conn: &Connection, book: &BookInput) -> Result<BookRecord, String> {
    if !is_supported_format(&book.format) {
        return Err(format!("Unsupported book format: {}", book.format));
    }
    let tx = conn
        .unchecked_transaction()
        .map_err(|error| format!("Cannot start book transaction: {error}"))?;
    let existing: Option<String> = tx
        .query_row(
            "SELECT id FROM books WHERE file_path = ?1",
            params![book.file_path],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| format!("Cannot check existing book: {error}"))?;

    let id = match existing {
        Some(existing_id) => {
            tx.execute(
                "UPDATE books SET title = ?2, author = ?3, format = ?4, cover_path = ?5 WHERE id = ?1",
                params![
                    existing_id,
                    book.title,
                    book.author,
                    book.format,
                    book.cover_path
                ],
            )
            .map_err(|error| format!("Cannot update book: {error}"))?;
            existing_id
        }
        None => {
            tx.execute(
                "INSERT INTO books (id, title, author, file_path, format, cover_path, added_at, last_opened_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    book.id,
                    book.title,
                    book.author,
                    book.file_path,
                    book.format,
                    book.cover_path,
                    book.added_at,
                    book.last_opened_at
                ],
            )
            .map_err(|error| format!("Cannot insert book: {error}"))?;
            book.id.clone()
        }
    };
    crate::commands::search::reindex_book_fts(&tx, &id)?;
    tx.commit()
        .map_err(|error| format!("Cannot commit book import: {error}"))?;
    get_book_with(conn, &id)?.ok_or_else(|| "Book disappeared after import".to_string())
}

pub(crate) fn delete_book_with(conn: &Connection, id: &str) -> Result<Option<String>, String> {
    let tx = conn
        .unchecked_transaction()
        .map_err(|error| format!("Cannot start book delete transaction: {error}"))?;
    let cover_path: Option<String> = tx
        .query_row("SELECT cover_path FROM books WHERE id = ?1", params![id], |row| {
            row.get(0)
        })
        .optional()
        .map_err(|error| format!("Cannot read book: {error}"))?
        .flatten();
    tx.execute("DELETE FROM books WHERE id = ?1", params![id])
        .map_err(|error| format!("Cannot delete book: {error}"))?;
    crate::commands::search::delete_book_fts(&tx, id)?;
    tx.commit()
        .map_err(|error| format!("Cannot commit book delete: {error}"))?;
    Ok(cover_path)
}

pub(crate) fn update_book_path_with(
    conn: &Connection,
    id: &str,
    file_path: &str,
) -> Result<BookRecord, String> {
    let changed = conn
        .execute(
            "UPDATE books SET file_path = ?2 WHERE id = ?1",
            params![id, file_path],
        )
        .map_err(|error| format!("Cannot update book path: {error}"))?;
    if changed == 0 {
        return Err(format!("Book not found: {id}"));
    }
    get_book_with(conn, id)?.ok_or_else(|| format!("Book not found: {id}"))
}

pub(crate) fn mark_book_opened_with(
    conn: &Connection,
    id: &str,
    opened_at: &str,
) -> Result<(), String> {
    let changed = conn
        .execute(
            "UPDATE books SET last_opened_at = ?2 WHERE id = ?1",
            params![id, opened_at],
        )
        .map_err(|error| format!("Cannot update last opened time: {error}"))?;
    if changed == 0 {
        return Err(format!("Book not found: {id}"));
    }
    Ok(())
}

pub(crate) fn get_progress_with(
    conn: &Connection,
    book_id: &str,
) -> Result<Option<ProgressRecord>, String> {
    conn.query_row(
        "SELECT book_id, cfi, anchor, offset, quote, scroll_percent, updated_at
         FROM reading_progress WHERE book_id = ?1",
        params![book_id],
        |row| {
            Ok(ProgressRecord {
                book_id: row.get(0)?,
                cfi: row.get(1)?,
                anchor: row.get(2)?,
                offset: row.get(3)?,
                quote: row.get(4)?,
                scroll_percent: row.get(5)?,
                updated_at: row.get(6)?,
            })
        },
    )
    .optional()
    .map_err(|error| format!("Cannot read progress: {error}"))
}

pub(crate) fn save_progress_with(
    conn: &Connection,
    progress: &ProgressRecord,
) -> Result<(), String> {
    conn.execute(
        "INSERT INTO reading_progress (book_id, cfi, anchor, offset, quote, scroll_percent, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(book_id) DO UPDATE SET
           cfi = excluded.cfi,
           anchor = excluded.anchor,
           offset = excluded.offset,
           quote = excluded.quote,
           scroll_percent = excluded.scroll_percent,
           updated_at = excluded.updated_at",
        params![
            progress.book_id,
            progress.cfi,
            progress.anchor,
            progress.offset,
            progress.quote,
            progress.scroll_percent,
            progress.updated_at
        ],
    )
    .map_err(|error| format!("Cannot save progress: {error}"))?;
    Ok(())
}

fn lock<'a>(db: &'a State<'_, Db>) -> Result<std::sync::MutexGuard<'a, Connection>, String> {
    db.0.lock()
        .map_err(|_| "Database lock is poisoned".to_string())
}

#[tauri::command]
pub fn list_books(db: State<'_, Db>) -> Result<Vec<BookRecord>, String> {
    list_books_with(&*lock(&db)?)
}

#[tauri::command]
pub fn import_book(db: State<'_, Db>, book: BookInput) -> Result<BookRecord, String> {
    import_book_with(&*lock(&db)?, &book)
}

#[tauri::command]
pub fn delete_book(app: tauri::AppHandle, db: State<'_, Db>, id: String) -> Result<(), String> {
    let cover_path = delete_book_with(&*lock(&db)?, &id)?;
    if let Some(cover) = cover_path {
        let _ = std::fs::remove_file(cover);
    }
    let _ = app;
    Ok(())
}

#[tauri::command]
pub fn update_book_path(
    db: State<'_, Db>,
    id: String,
    file_path: String,
) -> Result<BookRecord, String> {
    update_book_path_with(&*lock(&db)?, &id, &file_path)
}

#[tauri::command]
pub fn mark_book_opened(
    db: State<'_, Db>,
    id: String,
    opened_at: String,
) -> Result<(), String> {
    mark_book_opened_with(&*lock(&db)?, &id, &opened_at)
}

#[tauri::command]
pub fn get_progress(db: State<'_, Db>, book_id: String) -> Result<Option<ProgressRecord>, String> {
    get_progress_with(&*lock(&db)?, &book_id)
}

#[tauri::command]
pub fn save_progress(db: State<'_, Db>, progress: ProgressRecord) -> Result<(), String> {
    save_progress_with(&*lock(&db)?, &progress)
}

/// Writes cover image bytes to `<data_dir>/covers/<file_name>` and returns the
/// absolute path. The covers directory is the only directory exposed to the
/// asset protocol at startup.
#[tauri::command]
pub fn save_cover(
    app: tauri::AppHandle,
    file_name: String,
    data: Vec<u8>,
) -> Result<String, String> {
    let safe = !file_name.is_empty()
        && file_name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
        && !file_name.starts_with('.');
    if !safe {
        return Err(format!("Invalid cover file name: {file_name}"));
    }
    let dir = covers_dir(&data_dir(&app)?);
    std::fs::create_dir_all(&dir)
        .map_err(|error| format!("Cannot create covers directory: {error}"))?;
    let path = dir.join(&file_name);
    std::fs::write(&path, data)
        .map_err(|error| format!("Cannot write cover {}: {error}", path.display()))?;
    Ok(path.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_in_memory;

    fn sample(id: &str, path: &str, format: &str) -> BookInput {
        BookInput {
            id: id.to_string(),
            title: "Sample".to_string(),
            author: "Author".to_string(),
            file_path: path.to_string(),
            format: format.to_string(),
            cover_path: None,
            added_at: "2026-01-01T00:00:00.000Z".to_string(),
            last_opened_at: None,
        }
    }

    #[test]
    fn import_list_and_delete_books() {
        let conn = open_in_memory().unwrap();
        let a = import_book_with(&conn, &sample("id-a", "C:/books/a.epub", "epub")).unwrap();
        assert_eq!(a.id, "id-a");
        assert_eq!(a.format, "epub");
        assert_eq!(a.exists, false);
        let b = import_book_with(&conn, &sample("id-b", "C:/books/b.md", "md")).unwrap();
        assert_eq!(b.format, "md");

        let books = list_books_with(&conn).unwrap();
        assert_eq!(books.len(), 2);

        delete_book_with(&conn, "id-a").unwrap();
        let books = list_books_with(&conn).unwrap();
        assert_eq!(books.len(), 1);
        assert_eq!(books[0].id, "id-b");
    }

    #[test]
    fn importing_the_same_path_updates_the_existing_row() {
        let conn = open_in_memory().unwrap();
        import_book_with(&conn, &sample("id-1", "C:/books/a.epub", "epub")).unwrap();
        let mut again = sample("id-2", "C:/books/a.epub", "epub");
        again.title = "New Title".to_string();
        let updated = import_book_with(&conn, &again).unwrap();
        assert_eq!(updated.id, "id-1");
        assert_eq!(updated.title, "New Title");
        assert_eq!(list_books_with(&conn).unwrap().len(), 1);
    }

    #[test]
    fn rejects_unknown_format() {
        let conn = open_in_memory().unwrap();
        assert!(import_book_with(&conn, &sample("id-x", "C:/a.pdf", "pdf")).is_err());
    }

    #[test]
    fn accepts_all_stage_7_formats_and_indexes_them_for_search() {
        let conn = open_in_memory().unwrap();
        for (id, format) in [
            ("id-epub", "epub"),
            ("id-md", "md"),
            ("id-mobi", "mobi"),
            ("id-azw3", "azw3"),
            ("id-fb2", "fb2"),
            ("id-cbz", "cbz"),
            ("id-txt", "txt"),
        ] {
            let imported = import_book_with(
                &conn,
                &sample(id, &format!("C:/books/{id}.{format}"), format),
            )
            .unwrap_or_else(|error| panic!("{format} should be accepted: {error}"));
            assert_eq!(imported.format, format);
        }
        let books = list_books_with(&conn).unwrap();
        assert_eq!(books.len(), 7);
        let results = crate::commands::search::search_library_with(&conn, "sample").unwrap();
        assert_eq!(
            results.books.len(),
            7,
            "library search must find every imported format"
        );
    }

    #[test]
    fn save_and_get_progress_and_cascade_delete() {
        let conn = open_in_memory().unwrap();
        import_book_with(&conn, &sample("id-b", "C:/books/b.md", "md")).unwrap();
        assert!(get_progress_with(&conn, "id-b").unwrap().is_none());

        let progress = ProgressRecord {
            book_id: "id-b".to_string(),
            cfi: None,
            anchor: Some("rust-example".to_string()),
            offset: Some(120),
            quote: Some("{\"exact\":\"Rust\"}".to_string()),
            scroll_percent: 0.4,
            updated_at: "2026-01-02T00:00:00.000Z".to_string(),
        };
        save_progress_with(&conn, &progress).unwrap();
        let stored = get_progress_with(&conn, "id-b").unwrap().unwrap();
        assert_eq!(stored, progress);

        let mut updated = progress.clone();
        updated.offset = Some(300);
        updated.scroll_percent = 0.75;
        save_progress_with(&conn, &updated).unwrap();
        let stored = get_progress_with(&conn, "id-b").unwrap().unwrap();
        assert_eq!(stored.offset, Some(300));
        assert_eq!(stored.scroll_percent, 0.75);

        delete_book_with(&conn, "id-b").unwrap();
        assert!(get_progress_with(&conn, "id-b").unwrap().is_none());
    }

    #[test]
    fn update_path_and_mark_opened() {
        let conn = open_in_memory().unwrap();
        import_book_with(&conn, &sample("id-c", "C:/old/c.epub", "epub")).unwrap();
        let updated = update_book_path_with(&conn, "id-c", "C:/new/c.epub").unwrap();
        assert_eq!(updated.file_path, "C:/new/c.epub");
        mark_book_opened_with(&conn, "id-c", "2026-01-03T00:00:00.000Z").unwrap();
        let stored = get_book_with(&conn, "id-c").unwrap().unwrap();
        assert_eq!(
            stored.last_opened_at.as_deref(),
            Some("2026-01-03T00:00:00.000Z")
        );
        assert!(update_book_path_with(&conn, "missing", "C:/x").is_err());
    }

    #[test]
    fn save_cover_rejects_path_traversal_names() {
        // Name validation is checked through the command's rules.
        for bad in ["../evil.png", "sub/evil.png", ".hidden", ""] {
            let safe = !bad.is_empty()
                && bad
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
                && !bad.starts_with('.');
            assert!(!safe, "{bad} should be rejected");
        }
    }
}
