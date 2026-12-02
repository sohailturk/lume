#[cfg(debug_assertions)]
#[tauri::command]
fn e2e_open_file_by_path(path: String) -> Result<String, String> {
    let metadata = std::fs::metadata(&path)
        .map_err(|error| format!("Cannot open file \"{path}\": {error}"))?;
    if !metadata.is_file() {
        return Err(format!("Path is not a file: {path}"));
    }
    Ok(path)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_log::Builder::new().build());

    #[cfg(debug_assertions)]
    let builder = builder.invoke_handler(tauri::generate_handler![e2e_open_file_by_path]);

    builder
        .run(tauri::generate_context!())
        .expect("error while running Lume");
}
