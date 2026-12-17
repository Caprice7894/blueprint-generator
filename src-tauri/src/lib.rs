mod lan;

use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DraftFile {
    name: String,
    path: String,
    text: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SavedDraft {
    name: String,
    path: String,
}

fn display_name(path: &Path) -> String {
    path.file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("draft.yaml")
        .to_string()
}

fn path_to_string(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn read_draft(path: &Path) -> Result<DraftFile, String> {
    let text = std::fs::read_to_string(path)
        .map_err(|error| format!("Could not read {}: {error}", path.display()))?;

    Ok(DraftFile {
        name: display_name(path),
        path: path_to_string(path),
        text,
    })
}

fn picked_path(path: tauri_plugin_dialog::FilePath) -> Result<PathBuf, String> {
    path.into_path().map_err(|error| error.to_string())
}

#[tauri::command]
async fn open_draft(app: tauri::AppHandle) -> Result<Option<DraftFile>, String> {
    let picked = app
        .dialog()
        .file()
        .add_filter("Blueprint draft", &["yaml", "yml"])
        .blocking_pick_file();

    match picked {
        Some(path) => read_draft(&picked_path(path)?).map(Some),
        None => Ok(None),
    }
}

#[tauri::command]
async fn read_draft_path(path: String) -> Result<DraftFile, String> {
    read_draft(Path::new(&path))
}

#[tauri::command]
async fn choose_draft_save_path(
    app: tauri::AppHandle,
    suggested_name: Option<String>,
) -> Result<Option<String>, String> {
    let picked = app
        .dialog()
        .file()
        .set_file_name(suggested_name.unwrap_or_else(|| "draft.yaml".to_string()))
        .add_filter("Blueprint draft", &["yaml", "yml"])
        .blocking_save_file();

    match picked {
        Some(path) => Ok(Some(path_to_string(&picked_path(path)?))),
        None => Ok(None),
    }
}

#[tauri::command]
async fn save_draft(
    app: tauri::AppHandle,
    contents: String,
    suggested_name: Option<String>,
) -> Result<Option<SavedDraft>, String> {
    let picked = app
        .dialog()
        .file()
        .set_file_name(suggested_name.unwrap_or_else(|| "draft.yaml".to_string()))
        .add_filter("Blueprint draft", &["yaml", "yml"])
        .blocking_save_file();

    let Some(path) = picked else {
        return Ok(None);
    };

    let path = picked_path(path)?;
    std::fs::write(&path, contents)
        .map_err(|error| format!("Could not write {}: {error}", path.display()))?;

    Ok(Some(SavedDraft {
        name: display_name(&path),
        path: path_to_string(&path),
    }))
}

#[tauri::command]
async fn write_draft_file(path: String, contents: String) -> Result<(), String> {
    std::fs::write(&path, contents).map_err(|error| format!("Could not write {path}: {error}"))
}

#[tauri::command]
async fn confirm_dialog(
    app: tauri::AppHandle,
    message: String,
    title: Option<String>,
) -> Result<bool, String> {
    Ok(app
        .dialog()
        .message(message)
        .title(title.unwrap_or_else(|| "Blueprint Studio".to_string()))
        .buttons(MessageDialogButtons::OkCancel)
        .blocking_show())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(lan::LanState::default())
        .invoke_handler(tauri::generate_handler![
            open_draft,
            read_draft_path,
            choose_draft_save_path,
            save_draft,
            write_draft_file,
            confirm_dialog,
            lan::lan_host_start,
            lan::lan_host_stop,
            lan::lan_connect,
            lan::lan_send,
            lan::lan_close,
            lan::mcp_respond,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Blueprint Studio");
}
