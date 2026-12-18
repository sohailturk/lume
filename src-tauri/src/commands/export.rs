use std::path::Path;

pub(crate) fn write_export_file_to(path: &str, contents: &str) -> Result<(), String> {
    if path.trim().is_empty() {
        return Err("Export path is required".to_string());
    }
    let target = Path::new(path);
    if target.is_dir() {
        return Err(format!("Export path is a directory: {path}"));
    }
    if let Some(parent) = target.parent() {
        if !parent.as_os_str().is_empty() && !parent.is_dir() {
            return Err(format!("Export folder does not exist: {}", parent.display()));
        }
    }
    std::fs::write(target, contents.as_bytes())
        .map_err(|error| format!("Cannot write export file \"{path}\": {error}"))
}

/// Writes exported Markdown to the path chosen in the save dialog.
#[tauri::command]
pub fn write_export_file(path: String, contents: String) -> Result<(), String> {
    write_export_file_to(&path, &contents)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_path(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "lume-export-test-{}-{}",
            std::process::id(),
            name
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir.join("highlights.md")
    }

    #[test]
    fn writes_utf8_markdown_and_overwrites_existing_file() {
        let path = temp_path("write");
        let path_text = path.to_string_lossy().to_string();
        let first = "# Highlights — Sample Code\n_by Lume Fixtures_\n";
        write_export_file_to(&path_text, first).unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), first);

        let second = "# Highlights — Replaced\n";
        write_export_file_to(&path_text, second).unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), second);
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn rejects_missing_paths_directories_and_missing_folders() {
        assert!(write_export_file_to("", "content").is_err());
        let dir = std::env::temp_dir();
        assert!(write_export_file_to(&dir.to_string_lossy(), "content").is_err());
        let missing = std::env::temp_dir()
            .join("lume-export-test-missing-folder")
            .join("out.md");
        assert!(write_export_file_to(&missing.to_string_lossy(), "content").is_err());
    }
}
