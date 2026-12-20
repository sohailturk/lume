use crate::commands::library::BookRecord;
use crate::db::Db;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::State;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AnnotationSearchResult {
    pub id: String,
    pub book_id: String,
    pub book_title: String,
    pub anchor: String,
    pub selected_text: String,
    pub note: String,
    pub color: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LibrarySearchResults {
    pub books: Vec<BookRecord>,
    pub annotations: Vec<AnnotationSearchResult>,
}

/// Maximum number of results returned per group.
pub const SEARCH_RESULT_LIMIT: i64 = 50;
const MAX_QUERY_LENGTH: usize = 200;
const MAX_QUERY_TERMS: usize = 16;

/// Re-indexes a single book in `books_fts` from its current `books` row.
/// The caller is responsible for running this in the same transaction as the
/// base-table write.
pub(crate) fn reindex_book_fts(conn: &Connection, book_id: &str) -> Result<(), String> {
    conn.execute(
        "DELETE FROM books_fts WHERE book_id = ?1",
        params![book_id],
    )
    .map_err(|error| format!("Cannot clear book search index: {error}"))?;
    let row: Option<(String, String)> = conn
        .query_row(
            "SELECT title, author FROM books WHERE id = ?1",
            params![book_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(|error| format!("Cannot read book for search index: {error}"))?;
    if let Some((title, author)) = row {
        conn.execute(
            "INSERT INTO books_fts (title, author, book_id) VALUES (?1, ?2, ?3)",
            params![title, author, book_id],
        )
        .map_err(|error| format!("Cannot index book for search: {error}"))?;
    }
    Ok(())
}

/// Re-indexes a single annotation in `annotations_fts` from its current
/// `annotations` row. Call inside the base-table write transaction.
pub(crate) fn reindex_annotation_fts(conn: &Connection, annotation_id: &str) -> Result<(), String> {
    conn.execute(
        "DELETE FROM annotations_fts WHERE annotation_id = ?1",
        params![annotation_id],
    )
    .map_err(|error| format!("Cannot clear annotation search index: {error}"))?;
    let row: Option<(String, String, String)> = conn
        .query_row(
            "SELECT selected_text, note, book_id FROM annotations WHERE id = ?1",
            params![annotation_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()
        .map_err(|error| format!("Cannot read annotation for search index: {error}"))?;
    if let Some((selected_text, note, book_id)) = row {
        conn.execute(
            "INSERT INTO annotations_fts (selected_text, note, annotation_id, book_id)
             VALUES (?1, ?2, ?3, ?4)",
            params![selected_text, note, annotation_id, book_id],
        )
        .map_err(|error| format!("Cannot index annotation for search: {error}"))?;
    }
    Ok(())
}

/// Removes every FTS entry owned by a book (including its annotations). Call
/// before/after deleting the base rows inside a transaction because the
/// `ON DELETE CASCADE` removes annotations without triggers.
pub(crate) fn delete_book_fts(conn: &Connection, book_id: &str) -> Result<(), String> {
    conn.execute(
        "DELETE FROM books_fts WHERE book_id = ?1",
        params![book_id],
    )
    .map_err(|error| format!("Cannot remove book from search index: {error}"))?;
    conn.execute(
        "DELETE FROM annotations_fts WHERE book_id = ?1",
        params![book_id],
    )
    .map_err(|error| format!("Cannot remove book annotations from search index: {error}"))?;
    Ok(())
}

/// Removes one annotation from the FTS index.
pub(crate) fn delete_annotation_fts(conn: &Connection, annotation_id: &str) -> Result<(), String> {
    conn.execute(
        "DELETE FROM annotations_fts WHERE annotation_id = ?1",
        params![annotation_id],
    )
    .map_err(|error| format!("Cannot remove annotation from search index: {error}"))?;
    Ok(())
}

/// Builds a safe FTS5 MATCH expression from arbitrary user input. Each
/// alphanumeric token becomes a quoted prefix term; punctuation is ignored so
/// FTS operators typed by the user can never cause a syntax error.
pub fn build_fts_query(input: &str) -> Result<String, String> {
    if input.chars().count() > MAX_QUERY_LENGTH {
        return Err(format!(
            "Search query is too long (maximum {MAX_QUERY_LENGTH} characters)"
        ));
    }
    let tokens: Vec<String> = input
        .split(|c: char| !c.is_alphanumeric())
        .filter(|token| !token.is_empty())
        .take(MAX_QUERY_TERMS)
        .map(|token| format!("\"{}\"*", token.replace('"', "\"\"")))
        .collect();
    if tokens.is_empty() {
        return Err("Search query is required".to_string());
    }
    Ok(tokens.join(" "))
}

pub(crate) fn search_library_with(
    conn: &Connection,
    query: &str,
) -> Result<LibrarySearchResults, String> {
    let match_query = build_fts_query(query.trim())?;

    let mut book_stmt = conn
        .prepare(
            "SELECT books.id, books.title, books.author, books.file_path, books.format,
                    books.cover_path, books.added_at, books.last_opened_at
             FROM books_fts
             JOIN books ON books.id = books_fts.book_id
             WHERE books_fts MATCH ?1
             ORDER BY bm25(books_fts), books.title
             LIMIT ?2",
        )
        .map_err(|error| format!("Cannot prepare book search: {error}"))?;
    let books = book_stmt
        .query_map(params![match_query, SEARCH_RESULT_LIMIT], |row| {
            crate::commands::library::row_to_book(row)
        })
        .map_err(|error| format!("Cannot search books: {error}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("Cannot read book search results: {error}"))?;

    let mut annotation_stmt = conn
        .prepare(
            "SELECT annotations.id, annotations.book_id, books.title, annotations.anchor,
                    annotations.selected_text, annotations.note, annotations.color,
                    annotations.created_at
             FROM annotations_fts
             JOIN annotations ON annotations.id = annotations_fts.annotation_id
             JOIN books ON books.id = annotations.book_id
             WHERE annotations_fts MATCH ?1
             ORDER BY bm25(annotations_fts), annotations.created_at DESC
             LIMIT ?2",
        )
        .map_err(|error| format!("Cannot prepare annotation search: {error}"))?;
    let annotations = annotation_stmt
        .query_map(params![match_query, SEARCH_RESULT_LIMIT], |row| {
            Ok(AnnotationSearchResult {
                id: row.get(0)?,
                book_id: row.get(1)?,
                book_title: row.get(2)?,
                anchor: row.get(3)?,
                selected_text: row.get(4)?,
                note: row.get(5)?,
                color: row.get(6)?,
                created_at: row.get(7)?,
            })
        })
        .map_err(|error| format!("Cannot search annotations: {error}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("Cannot read annotation search results: {error}"))?;

    Ok(LibrarySearchResults { books, annotations })
}

#[tauri::command]
pub fn search_library(
    db: State<'_, Db>,
    query: String,
) -> Result<LibrarySearchResults, String> {
    let guard = db
        .0
        .lock()
        .map_err(|_| "Database lock is poisoned".to_string())?;
    search_library_with(&guard, &query)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::annotations::{
        create_annotation_with, delete_annotation_with, update_annotation_with, AnnotationInput,
    };
    use crate::commands::library::{
        delete_book_with, import_book_with, BookInput,
    };
    use crate::db::open_in_memory;

    fn book(id: &str, title: &str, author: &str, file_path: &str) -> BookInput {
        BookInput {
            id: id.to_string(),
            title: title.to_string(),
            author: author.to_string(),
            file_path: file_path.to_string(),
            format: "epub".to_string(),
            cover_path: None,
            added_at: "2026-01-01T00:00:00.000Z".to_string(),
            last_opened_at: None,
        }
    }

    fn annotation(id: &str, book_id: &str, text: &str, note: &str) -> AnnotationInput {
        AnnotationInput {
            id: id.to_string(),
            book_id: book_id.to_string(),
            anchor: "epubcfi(/6/2!/4/2)".to_string(),
            selected_text: text.to_string(),
            note: note.to_string(),
            color: "yellow".to_string(),
            created_at: "2026-01-02T00:00:00.000Z".to_string(),
        }
    }

    #[test]
    fn build_fts_query_sanitizes_and_requires_terms() {
        assert_eq!(
            build_fts_query("Lume fixtures").unwrap(),
            "\"Lume\"* \"fixtures\"*"
        );
        assert_eq!(
            build_fts_query("  note: \"quoted\" AND (thing)*  ").unwrap(),
            "\"note\"* \"quoted\"* \"AND\"* \"thing\"*"
        );
        assert!(build_fts_query("   ").is_err());
        assert!(build_fts_query("*** !!!").is_err());
        assert!(build_fts_query(&"a".repeat(MAX_QUERY_LENGTH + 1)).is_err());
        // Quotes and FTS operators are never interpreted as syntax.
        assert!(build_fts_query("\"unterminated OR NEAR(").is_ok());
    }

    #[test]
    fn search_finds_books_by_title_and_author() {
        let conn = open_in_memory().unwrap();
        import_book_with(
            &conn,
            &book("b1", "Sample Code", "Lume Fixtures", "C:/books/sample.epub"),
        )
        .unwrap();
        import_book_with(
            &conn,
            &book("b2", "Rust Systems", "Ada Lovelace", "C:/books/rust.epub"),
        )
        .unwrap();

        let by_title = search_library_with(&conn, "sample").unwrap();
        assert_eq!(by_title.books.len(), 1);
        assert_eq!(by_title.books[0].id, "b1");
        let prefix = search_library_with(&conn, "samp").unwrap();
        assert_eq!(prefix.books[0].id, "b1", "prefix search matches");
        let by_author = search_library_with(&conn, "lovelace").unwrap();
        assert_eq!(by_author.books.len(), 1);
        assert_eq!(by_author.books[0].title, "Rust Systems");
        let stemmed = search_library_with(&conn, "fixture").unwrap();
        assert_eq!(stemmed.books.len(), 1, "porter stemming matches fixtures");
        assert!(search_library_with(&conn, "missing").unwrap().books.is_empty());
    }

    #[test]
    fn search_finds_annotations_by_note_and_selected_text() {
        let conn = open_in_memory().unwrap();
        import_book_with(
            &conn,
            &book("b1", "Sample Code", "Lume Fixtures", "C:/books/sample.epub"),
        )
        .unwrap();
        create_annotation_with(
            &conn,
            &annotation("a1", "b1", "LUME_CH1_MARKER", "Remember the fixture pipeline"),
        )
        .unwrap();
        create_annotation_with(
            &conn,
            &annotation("a2", "b1", "Second selection", "Unrelated thought"),
        )
        .unwrap();

        let by_note = search_library_with(&conn, "pipeline").unwrap();
        assert_eq!(by_note.annotations.len(), 1);
        assert_eq!(by_note.annotations[0].id, "a1");
        assert_eq!(by_note.annotations[0].book_title, "Sample Code");
        assert_eq!(by_note.annotations[0].note, "Remember the fixture pipeline");
        assert_eq!(by_note.annotations[0].book_id, "b1");

        let by_selection = search_library_with(&conn, "LUME_CH1").unwrap();
        assert_eq!(by_selection.annotations[0].id, "a1");
        let stemmed = search_library_with(&conn, "thoughts").unwrap();
        // Porter stems "thoughts" -> "thought", matching "thought".
        assert_eq!(stemmed.annotations[0].id, "a2");
    }

    #[test]
    fn fts_index_stays_in_sync_with_writes_and_deletes() {
        let conn = open_in_memory().unwrap();
        import_book_with(
            &conn,
            &book("b1", "Original Title", "First Author", "C:/books/a.epub"),
        )
        .unwrap();
        assert_eq!(search_library_with(&conn, "original").unwrap().books.len(), 1);

        // Re-importing the same path updates the title/author and FTS row.
        import_book_with(
            &conn,
            &book("b2", "Renamed Volume", "Second Writer", "C:/books/a.epub"),
        )
        .unwrap();
        assert!(search_library_with(&conn, "original").unwrap().books.is_empty());
        assert_eq!(search_library_with(&conn, "renamed").unwrap().books[0].id, "b1");
        assert_eq!(search_library_with(&conn, "writer").unwrap().books[0].id, "b1");
        let index_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM books_fts", [], |row| row.get(0))
            .unwrap();
        assert_eq!(index_count, 1, "updating a book must not duplicate its index row");

        create_annotation_with(&conn, &annotation("a1", "b1", "alpha text", "first note")).unwrap();
        assert_eq!(search_library_with(&conn, "first").unwrap().annotations.len(), 1);
        assert_eq!(search_library_with(&conn, "alpha").unwrap().annotations.len(), 1);

        update_annotation_with(&conn, "a1", "changed note wording", "green").unwrap();
        assert!(search_library_with(&conn, "first").unwrap().annotations.is_empty());
        assert_eq!(
            search_library_with(&conn, "changed").unwrap().annotations[0].id,
            "a1"
        );
        assert_eq!(
            search_library_with(&conn, "alpha").unwrap().annotations[0].id,
            "a1",
            "selected_text remains indexed after a note update"
        );
        let annotation_index_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM annotations_fts", [], |row| row.get(0))
            .unwrap();
        assert_eq!(annotation_index_count, 1);

        delete_annotation_with(&conn, "a1").unwrap();
        assert!(search_library_with(&conn, "changed").unwrap().annotations.is_empty());
        let annotation_index_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM annotations_fts", [], |row| row.get(0))
            .unwrap();
        assert_eq!(annotation_index_count, 0);

        create_annotation_with(&conn, &annotation("a2", "b1", "text two", "stay searchable")).unwrap();
        delete_book_with(&conn, "b1").unwrap();
        assert!(search_library_with(&conn, "renamed").unwrap().books.is_empty());
        assert!(search_library_with(&conn, "searchable").unwrap().annotations.is_empty());
        let books_index: i64 = conn
            .query_row("SELECT COUNT(*) FROM books_fts", [], |row| row.get(0))
            .unwrap();
        let annotations_index: i64 = conn
            .query_row("SELECT COUNT(*) FROM annotations_fts", [], |row| row.get(0))
            .unwrap();
        assert_eq!(books_index, 0);
        assert_eq!(annotations_index, 0);
    }

    #[test]
    fn search_rejects_empty_input_and_limits_results() {
        let conn = open_in_memory().unwrap();
        assert!(search_library_with(&conn, "  ").is_err());
        for index in 0..(SEARCH_RESULT_LIMIT + 5) {
            import_book_with(
                &conn,
                &book(
                    &format!("b{index}"),
                    &format!("Common Title {index}"),
                    "Author",
                    &format!("C:/books/{index}.epub"),
                ),
            )
            .unwrap();
        }
        let results = search_library_with(&conn, "common").unwrap();
        assert_eq!(results.books.len() as i64, SEARCH_RESULT_LIMIT);
    }
}
