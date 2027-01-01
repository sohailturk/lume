mod commands;
mod db;

use tauri::Manager;

// wry 0.58 passes these WebView2 defaults when no additional_browser_args are
// configured. Setting additional_browser_args replaces that string, so merge
// our flags with the defaults instead of clobbering them.
const WRY_WEBVIEW2_DEFAULT_ARGS: &str =
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";

/// Reads a picked book file and returns its raw bytes to the frontend.
/// The frontend turns the bytes into a `File` and parses it with foliate-js.
/// For Markdown files, the containing directory is added to the asset protocol
/// scope so relative local images can be loaded via `convertFileSrc`.
#[tauri::command]
fn read_book_file(app: tauri::AppHandle, path: String) -> Result<tauri::ipc::Response, String> {
    let metadata = std::fs::metadata(&path)
        .map_err(|error| format!("Cannot open file \"{path}\": {error}"))?;
    if !metadata.is_file() {
        return Err(format!("Path is not a file: {path}"));
    }
    let bytes = std::fs::read(&path)
        .map_err(|error| format!("Cannot read file \"{path}\": {error}"))?;
    if std::path::Path::new(&path)
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("md"))
    {
        if let Some(directory) = std::path::Path::new(&path).parent() {
            let _ = app.asset_protocol_scope().allow_directory(directory, true);
        }
    }
    Ok(tauri::ipc::Response::new(bytes))
}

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
    // Only used by `scripts/verify-stage6-installer.mjs` in CI. Never set in production builds.
    let cdp_port = std::env::var("LUME_CDP_PORT")
        .ok()
        .and_then(|value| value.parse::<u16>().ok());

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_log::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .setup(move |app| {
            let dir = db::data_dir(app.handle())
                .map_err(|error| std::io::Error::other(format!("data dir: {error}")))?;
            std::fs::create_dir_all(&dir).map_err(|error| {
                std::io::Error::other(format!("cannot create data dir: {error}"))
            })?;
            let conn = db::open(&dir.join("lume.db"))
                .map_err(|error| std::io::Error::other(format!("database: {error}")))?;
            app.manage(db::Db(std::sync::Mutex::new(conn)));

            let covers = db::covers_dir(&dir);
            std::fs::create_dir_all(&covers).map_err(|error| {
                std::io::Error::other(format!("cannot create covers dir: {error}"))
            })?;
            let _ = app.asset_protocol_scope().allow_directory(&covers, true);

            if let Some(port) = cdp_port {
                let windows = app.config().app.windows.clone();
                for window_config in &windows {
                    let base_args = window_config
                        .additional_browser_args
                        .as_deref()
                        .unwrap_or(WRY_WEBVIEW2_DEFAULT_ARGS);
                    let browser_args = format!(
                        "{base_args} --remote-debugging-port={port} --remote-allow-origins=*"
                    );
                    tauri::WebviewWindowBuilder::from_config(app.handle(), window_config)?
                        .additional_browser_args(&browser_args)
                        .build()?;
                }
            }
            Ok(())
        });

    #[cfg(debug_assertions)]
    let builder = builder.invoke_handler(tauri::generate_handler![
        read_book_file,
        e2e_open_file_by_path,
        commands::library::list_books,
        commands::library::import_book,
        commands::library::delete_book,
        commands::library::update_book_path,
        commands::library::mark_book_opened,
        commands::library::get_progress,
        commands::library::save_progress,
        commands::library::save_cover,
        commands::annotations::list_annotations,
        commands::annotations::create_annotation,
        commands::annotations::update_annotation,
        commands::annotations::delete_annotation,
        commands::search::search_library,
        commands::export::write_export_file,
        commands::preferences::get_preference,
        commands::preferences::set_preference
    ]);

    #[cfg(not(debug_assertions))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        read_book_file,
        commands::library::list_books,
        commands::library::import_book,
        commands::library::delete_book,
        commands::library::update_book_path,
        commands::library::mark_book_opened,
        commands::library::get_progress,
        commands::library::save_progress,
        commands::library::save_cover,
        commands::annotations::list_annotations,
        commands::annotations::create_annotation,
        commands::annotations::update_annotation,
        commands::annotations::delete_annotation,
        commands::search::search_library,
        commands::export::write_export_file,
        commands::preferences::get_preference,
        commands::preferences::set_preference
    ]);

    let mut context = tauri::generate_context!();
    if cdp_port.is_some() {
        // Suppress Tauri's implicit window creation so the CDP-enabled builder
        // in setup is solely responsible for creating the configured windows.
        for window in &mut context.config_mut().app.windows {
            window.create = false;
        }
    }

    builder
        .run(context)
        .expect("error while running Lume");
}
