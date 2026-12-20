use crate::db::Db;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::State;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AnnotationRecord {
    pub id: String,
    pub book_id: String,
    pub anchor: String,
    pub selected_text: String,
    pub note: String,
    pub color: String,
    pub created_at: String,
}

pub type AnnotationInput = AnnotationRecord;

pub const ANNOTATION_COLORS: [&str; 4] = ["yellow", "green", "blue", "pink"];

fn validate_color(color: &str) -> Result<(), String> {
    if ANNOTATION_COLORS.contains(&color) {
        Ok(())
    } else {
        Err(format!("Unsupported annotation color: {color}"))
    }
}

fn validate_annotation(annotation: &AnnotationInput) -> Result<(), String> {
    if annotation.id.is_empty() {
        return Err("Annotation id is required".to_string());
    }
    if annotation.book_id.is_empty() {
        return Err("Annotation book id is required".to_string());
    }
    if annotation.anchor.is_empty() {
        return Err("Annotation anchor is required".to_string());
    }
    if annotation.selected_text.trim().is_empty() {
        return Err("Annotation selected text is required".to_string());
    }
    if annotation.created_at.is_empty() {
        return Err("Annotation created time is required".to_string());
    }
    validate_color(&annotation.color)
}

pub(crate) fn list_annotations_with(
    conn: &Connection,
    book_id: &str,
) -> Result<Vec<AnnotationRecord>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, book_id, anchor, selected_text, note, color, created_at
             FROM annotations WHERE book_id = ?1
             ORDER BY created_at ASC, id ASC",
        )
        .map_err(|error| format!("Cannot list annotations: {error}"))?;
    let rows = stmt
        .query_map(params![book_id], |row| {
            Ok(AnnotationRecord {
                id: row.get(0)?,
                book_id: row.get(1)?,
                anchor: row.get(2)?,
                selected_text: row.get(3)?,
                note: row.get(4)?,
                color: row.get(5)?,
                created_at: row.get(6)?,
            })
        })
        .map_err(|error| format!("Cannot list annotations: {error}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("Cannot list annotations: {error}"))
}

pub(crate) fn create_annotation_with(
    conn: &Connection,
    annotation: &AnnotationInput,
) -> Result<AnnotationRecord, String> {
    validate_annotation(annotation)?;
    let tx = conn
        .unchecked_transaction()
        .map_err(|error| format!("Cannot start annotation transaction: {error}"))?;
    tx.execute(
        "INSERT INTO annotations (id, book_id, anchor, selected_text, note, color, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            annotation.id,
            annotation.book_id,
            annotation.anchor,
            annotation.selected_text,
            annotation.note,
            annotation.color,
            annotation.created_at
        ],
    )
    .map_err(|error| format!("Cannot create annotation: {error}"))?;
    crate::commands::search::reindex_annotation_fts(&tx, &annotation.id)?;
    tx.commit()
        .map_err(|error| format!("Cannot commit annotation create: {error}"))?;
    Ok(annotation.clone())
}

pub(crate) fn update_annotation_with(
    conn: &Connection,
    id: &str,
    note: &str,
    color: &str,
) -> Result<AnnotationRecord, String> {
    validate_color(color)?;
    let tx = conn
        .unchecked_transaction()
        .map_err(|error| format!("Cannot start annotation transaction: {error}"))?;
    let changed = tx
        .execute(
            "UPDATE annotations SET note = ?2, color = ?3 WHERE id = ?1",
            params![id, note, color],
        )
        .map_err(|error| format!("Cannot update annotation: {error}"))?;
    if changed == 0 {
        return Err(format!("Annotation not found: {id}"));
    }
    crate::commands::search::reindex_annotation_fts(&tx, id)?;
    let record = tx
        .query_row(
            "SELECT id, book_id, anchor, selected_text, note, color, created_at
             FROM annotations WHERE id = ?1",
            params![id],
            |row| {
                Ok(AnnotationRecord {
                    id: row.get(0)?,
                    book_id: row.get(1)?,
                    anchor: row.get(2)?,
                    selected_text: row.get(3)?,
                    note: row.get(4)?,
                    color: row.get(5)?,
                    created_at: row.get(6)?,
                })
            },
        )
        .map_err(|error| format!("Cannot read annotation after update: {error}"))?;
    tx.commit()
        .map_err(|error| format!("Cannot commit annotation update: {error}"))?;
    Ok(record)
}

pub(crate) fn delete_annotation_with(conn: &Connection, id: &str) -> Result<(), String> {
    let tx = conn
        .unchecked_transaction()
        .map_err(|error| format!("Cannot start annotation transaction: {error}"))?;
    let changed = tx
        .execute("DELETE FROM annotations WHERE id = ?1", params![id])
        .map_err(|error| format!("Cannot delete annotation: {error}"))?;
    if changed == 0 {
        return Err(format!("Annotation not found: {id}"));
    }
    crate::commands::search::delete_annotation_fts(&tx, id)?;
    tx.commit()
        .map_err(|error| format!("Cannot commit annotation delete: {error}"))?;
    Ok(())
}

fn lock<'a>(db: &'a State<'_, Db>) -> Result<std::sync::MutexGuard<'a, Connection>, String> {
    db.0.lock()
        .map_err(|_| "Database lock is poisoned".to_string())
}

#[tauri::command]
pub fn list_annotations(
    db: State<'_, Db>,
    book_id: String,
) -> Result<Vec<AnnotationRecord>, String> {
    list_annotations_with(&*lock(&db)?, &book_id)
}

#[tauri::command]
pub fn create_annotation(
    db: State<'_, Db>,
    annotation: AnnotationInput,
) -> Result<AnnotationRecord, String> {
    create_annotation_with(&*lock(&db)?, &annotation)
}

#[tauri::command]
pub fn update_annotation(
    db: State<'_, Db>,
    id: String,
    note: String,
    color: String,
) -> Result<AnnotationRecord, String> {
    update_annotation_with(&*lock(&db)?, &id, &note, &color)
}

#[tauri::command]
pub fn delete_annotation(db: State<'_, Db>, id: String) -> Result<(), String> {
    delete_annotation_with(&*lock(&db)?, &id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::library::{delete_book_with, import_book_with, BookInput};
    use crate::db::open_in_memory;

    fn sample_book() -> BookInput {
        BookInput {
            id: "book-1".to_string(),
            title: "Sample".to_string(),
            author: "Author".to_string(),
            file_path: "C:/books/sample.epub".to_string(),
            format: "epub".to_string(),
            cover_path: None,
            added_at: "2026-01-01T00:00:00.000Z".to_string(),
            last_opened_at: None,
        }
    }

    fn sample(id: &str, anchor: &str) -> AnnotationInput {
        AnnotationInput {
            id: id.to_string(),
            book_id: "book-1".to_string(),
            anchor: anchor.to_string(),
            selected_text: "Selected text".to_string(),
            note: "".to_string(),
            color: "yellow".to_string(),
            created_at: "2026-01-02T00:00:00.000Z".to_string(),
        }
    }

    #[test]
    fn create_list_update_delete_annotation() {
        let conn = open_in_memory().unwrap();
        import_book_with(&conn, &sample_book()).unwrap();
        assert!(list_annotations_with(&conn, "book-1").unwrap().is_empty());

        let created = create_annotation_with(&conn, &sample("a1", "epubcfi(/6/2!/4/2)")).unwrap();
        assert_eq!(created.id, "a1");
        create_annotation_with(&conn, &sample("a2", "epubcfi(/6/2!/4/4)")).unwrap();
        let listed = list_annotations_with(&conn, "book-1").unwrap();
        assert_eq!(listed.len(), 2);
        assert_eq!(listed[0].id, "a1");

        let updated = update_annotation_with(&conn, "a1", "A useful note", "green").unwrap();
        assert_eq!(updated.note, "A useful note");
        assert_eq!(updated.color, "green");
        assert_eq!(updated.selected_text, "Selected text");
        let listed = list_annotations_with(&conn, "book-1").unwrap();
        assert_eq!(listed[0].note, "A useful note");
        assert_eq!(listed[0].color, "green");

        delete_annotation_with(&conn, "a1").unwrap();
        assert_eq!(list_annotations_with(&conn, "book-1").unwrap().len(), 1);
        assert!(delete_annotation_with(&conn, "a1").is_err());
    }

    #[test]
    fn annotation_validation_rejects_bad_input() {
        let conn = open_in_memory().unwrap();
        import_book_with(&conn, &sample_book()).unwrap();
        let mut bad = sample("a1", "cfi");
        bad.color = "purple".to_string();
        assert!(create_annotation_with(&conn, &bad).is_err());

        let mut empty_text = sample("a2", "cfi");
        empty_text.selected_text = "   ".to_string();
        assert!(create_annotation_with(&conn, &empty_text).is_err());

        let mut empty_anchor = sample("a3", "cfi");
        empty_anchor.anchor = "".to_string();
        assert!(create_annotation_with(&conn, &empty_anchor).is_err());

        create_annotation_with(&conn, &sample("a4", "cfi")).unwrap();
        assert!(update_annotation_with(&conn, "a4", "note", "purple").is_err());
        assert!(update_annotation_with(&conn, "missing", "note", "pink").is_err());
    }

    #[test]
    fn deleting_book_cascades_annotations() {
        let conn = open_in_memory().unwrap();
        import_book_with(&conn, &sample_book()).unwrap();
        create_annotation_with(&conn, &sample("a1", "cfi")).unwrap();
        delete_book_with(&conn, "book-1").unwrap();
        assert!(list_annotations_with(&conn, "book-1").unwrap().is_empty());
    }
}
