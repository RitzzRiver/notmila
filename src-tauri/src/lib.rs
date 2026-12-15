mod assets;
mod db;
mod importer;
mod links;

use serde::Serialize;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::State;
use uuid::Uuid;

pub struct AppState {
    pub db: Arc<Mutex<db::Connection>>,
    pub data_dir: PathBuf,
    pub upload_dir: PathBuf,
    pub asset_base: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RuntimeInfo {
    asset_base: String,
    data_dir: String,
}

#[derive(Serialize)]
struct BoardsPayload {
    boards: Vec<db::Board>,
}

#[derive(Serialize)]
struct BoardPayload {
    board: db::Board,
    path: Vec<db::Board>,
    cards: Vec<db::Card>,
}

#[derive(Serialize)]
struct BoardPayloadOnly {
    board: db::Board,
}

#[derive(Serialize)]
struct CardPayload {
    card: db::Card,
}

#[derive(Serialize)]
struct OkPayload {
    ok: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct UploadedAsset {
    asset: db::Asset,
    #[serde(skip_serializing_if = "Option::is_none")]
    width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    height: Option<u32>,
}

fn lock_db(state: &AppState) -> Result<std::sync::MutexGuard<'_, db::Connection>, String> {
    state
        .db
        .lock()
        .map_err(|_| "No se pudo acceder a la base de datos.".to_string())
}

#[tauri::command]
fn get_runtime_info(state: State<'_, AppState>) -> RuntimeInfo {
    RuntimeInfo {
        asset_base: state.asset_base.clone(),
        data_dir: state.data_dir.to_string_lossy().to_string(),
    }
}

#[tauri::command]
fn get_boards(state: State<'_, AppState>) -> Result<BoardsPayload, String> {
    let conn = lock_db(&state)?;
    let boards = db::list_boards(&conn).map_err(|error| error.to_string())?;
    Ok(BoardsPayload { boards })
}

#[tauri::command]
fn get_board(id: String, state: State<'_, AppState>) -> Result<BoardPayload, String> {
    let conn = lock_db(&state)?;
    let board = db::get_board(&conn, &id)
        .map_err(|error| error.to_string())?
        .ok_or_else(|| "Board no encontrada.".to_string())?;
    let path = db::board_path(&conn, &id).map_err(|error| error.to_string())?;
    let cards = db::list_cards(&conn, &id).map_err(|error| error.to_string())?;
    Ok(BoardPayload { board, path, cards })
}

#[tauri::command]
fn create_board(
    input: db::CreateBoardInput,
    state: State<'_, AppState>,
) -> Result<BoardPayloadOnly, String> {
    let conn = lock_db(&state)?;
    if let Some(ref parent_id) = input.parent_id {
        if db::get_board(&conn, parent_id)
            .map_err(|error| error.to_string())?
            .is_none()
        {
            return Err("La board padre no existe.".to_string());
        }
    }
    let board = db::create_board(&conn, input).map_err(|error| error.to_string())?;
    Ok(BoardPayloadOnly { board })
}

#[tauri::command]
fn update_board(
    id: String,
    patch: db::BoardPatch,
    state: State<'_, AppState>,
) -> Result<BoardPayloadOnly, String> {
    let conn = lock_db(&state)?;
    if let Some(ref parent_id) = patch.parent_id {
        if db::get_board(&conn, parent_id)
            .map_err(|error| error.to_string())?
            .is_none()
        {
            return Err("La board padre no existe.".to_string());
        }
    }
    let board = db::update_board(&conn, &id, patch)
        .map_err(|error| error.to_string())?
        .ok_or_else(|| "Board no encontrada.".to_string())?;
    Ok(BoardPayloadOnly { board })
}

#[tauri::command]
fn delete_board(id: String, state: State<'_, AppState>) -> Result<OkPayload, String> {
    let mut conn = lock_db(&state)?;
    if db::get_board(&conn, &id)
        .map_err(|error| error.to_string())?
        .is_none()
    {
        return Err("Board no encontrada.".to_string());
    }
    db::delete_board(&mut conn, &id).map_err(|error| error.to_string())?;
    Ok(OkPayload { ok: true })
}

#[tauri::command]
fn create_card(
    input: db::CreateCardInput,
    state: State<'_, AppState>,
) -> Result<CardPayload, String> {
    let conn = lock_db(&state)?;
    if db::get_board(&conn, &input.board_id)
        .map_err(|error| error.to_string())?
        .is_none()
    {
        return Err("Board no válida.".to_string());
    }
    if !db::CARD_TYPES.contains(&input.card_type.as_str()) {
        return Err("Tipo de tarjeta no válido.".to_string());
    }
    let card = db::create_card(&conn, input).map_err(|error| error.to_string())?;
    Ok(CardPayload { card })
}

#[tauri::command]
fn update_card(
    id: String,
    patch: db::CardPatch,
    state: State<'_, AppState>,
) -> Result<CardPayload, String> {
    let conn = lock_db(&state)?;
    let card = db::update_card(&conn, &id, patch)
        .map_err(|error| error.to_string())?
        .ok_or_else(|| "Tarjeta no encontrada.".to_string())?;
    Ok(CardPayload { card })
}

#[tauri::command]
fn delete_card(id: String, state: State<'_, AppState>) -> Result<OkPayload, String> {
    let conn = lock_db(&state)?;
    if !db::delete_card(&conn, &id).map_err(|error| error.to_string())? {
        return Err("Tarjeta no encontrada.".to_string());
    }
    Ok(OkPayload { ok: true })
}

#[tauri::command]
fn duplicate_card(id: String, state: State<'_, AppState>) -> Result<CardPayload, String> {
    let conn = lock_db(&state)?;
    let card = db::duplicate_card(&conn, &id)
        .map_err(|error| error.to_string())?
        .ok_or_else(|| "Tarjeta no encontrada.".to_string())?;
    Ok(CardPayload { card })
}

#[tauri::command]
fn upload_path(path: String, state: State<'_, AppState>) -> Result<UploadedAsset, String> {
    let source = PathBuf::from(&path);
    let metadata = fs::metadata(&source).map_err(|_| "No se encuentra el archivo.".to_string())?;
    if !metadata.is_file() {
        return Err("La ruta no es un archivo.".to_string());
    }
    let extension: String = source
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_lowercase()
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric())
        .collect();
    let suffix = if extension.is_empty() {
        String::new()
    } else {
        format!(".{extension}")
    };
    let filename = format!("{}{}", Uuid::new_v4(), suffix);
    fs::copy(&source, state.upload_dir.join(&filename))
        .map_err(|error| format!("No se pudo copiar el archivo: {error}"))?;
    let original_name = source
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| filename.clone());
    let mime = mime_guess::from_path(&source)
        .first_or_octet_stream()
        .to_string();
    let conn = lock_db(&state)?;
    let asset = db::create_asset(
        &conn,
        &filename,
        &original_name,
        &mime,
        metadata.len() as i64,
    )
    .map_err(|error| error.to_string())?;
    let dimensions = importer::image_dimensions(&source);
    Ok(UploadedAsset {
        asset,
        width: dimensions.map(|value| value.width),
        height: dimensions.map(|value| value.height),
    })
}

#[tauri::command]
fn upload_bytes(
    name: String,
    mime: String,
    bytes: Vec<u8>,
    state: State<'_, AppState>,
) -> Result<UploadedAsset, String> {
    let source_name = Path::new(&name)
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| "archivo".to_string());
    let extension: String = Path::new(&source_name)
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_lowercase()
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric())
        .collect();
    let suffix = if extension.is_empty() {
        String::new()
    } else {
        format!(".{extension}")
    };
    let filename = format!("{}{}", Uuid::new_v4(), suffix);
    fs::write(state.upload_dir.join(&filename), &bytes)
        .map_err(|error| format!("No se pudo guardar el archivo: {error}"))?;
    let mime = if mime.trim().is_empty() {
        mime_guess::from_path(&source_name)
            .first_or_octet_stream()
            .to_string()
    } else {
        mime
    };
    let conn = lock_db(&state)?;
    let asset = db::create_asset(
        &conn,
        &filename,
        &source_name,
        &mime,
        bytes.len() as i64,
    )
    .map_err(|error| error.to_string())?;
    let dimensions = importer::asset_dimensions_from_bytes(&bytes);
    Ok(UploadedAsset {
        asset,
        width: dimensions.map(|value| value.0),
        height: dimensions.map(|value| value.1),
    })
}

#[tauri::command]
fn scan_folder(path: String, depth: Option<u32>) -> importer::ScanResult {
    importer::scan_folder(&path, depth.unwrap_or(2))
}

#[tauri::command]
async fn import_folder(
    input: importer::ImportOptions,
    state: State<'_, AppState>,
) -> Result<importer::ImportResult, String> {
    {
        let conn = lock_db(&state)?;
        if db::get_board(&conn, &input.board_id)
            .map_err(|error| error.to_string())?
            .is_none()
        {
            return Err("Board de destino no válida.".to_string());
        }
    }
    let db = state.db.clone();
    let upload_dir = state.upload_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db
            .lock()
            .map_err(|_| "No se pudo acceder a la base de datos.".to_string())?;
        importer::import_folder(&conn, &upload_dir, input)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn link_preview(url: String) -> Result<links::LinkPreview, String> {
    links::fetch_link_preview(&url).await
}

#[tauri::command]
fn search(query: String, state: State<'_, AppState>) -> Result<db::SearchResults, String> {
    let trimmed = query.trim();
    if trimmed.chars().count() < 2 {
        return Ok(db::SearchResults {
            boards: Vec::new(),
            cards: Vec::new(),
        });
    }
    let conn = lock_db(&state)?;
    db::search_all(&conn, trimmed).map_err(|error| error.to_string())
}

#[tauri::command]
fn trash(state: State<'_, AppState>) -> Result<db::TrashData, String> {
    let conn = lock_db(&state)?;
    db::list_trash(&conn).map_err(|error| error.to_string())
}

#[tauri::command]
fn restore(kind: String, id: String, state: State<'_, AppState>) -> Result<OkPayload, String> {
    let mut conn = lock_db(&state)?;
    match kind.as_str() {
        "board" => {
            if !db::restore_board(&mut conn, &id).map_err(|error| error.to_string())? {
                return Err("Board no encontrada.".to_string());
            }
        }
        "card" => {
            if db::restore_card(&mut conn, &id)
                .map_err(|error| error.to_string())?
                .is_none()
            {
                return Err("Tarjeta no encontrada.".to_string());
            }
        }
        _ => return Err("Tipo no válido.".to_string()),
    }
    Ok(OkPayload { ok: true })
}

#[tauri::command]
fn purge(kind: String, id: String, state: State<'_, AppState>) -> Result<OkPayload, String> {
    let mut conn = lock_db(&state)?;
    match kind.as_str() {
        "board" => {
            if !db::purge_board(&mut conn, &id).map_err(|error| error.to_string())? {
                return Err("Board no encontrada.".to_string());
            }
        }
        "card" => {
            if !db::purge_card(&conn, &id).map_err(|error| error.to_string())? {
                return Err("Tarjeta no encontrada.".to_string());
            }
        }
        _ => return Err("Tipo no válido.".to_string()),
    }
    Ok(OkPayload { ok: true })
}

fn resolve_data_dir() -> PathBuf {
    if let Ok(value) = env::var("NOTMILA_DATA") {
        if !value.trim().is_empty() {
            return PathBuf::from(value);
        }
    }
    if cfg!(debug_assertions) {
        if let Some(project) = Path::new(env!("CARGO_MANIFEST_DIR")).parent() {
            return project.join("data");
        }
    }
    if let Ok(cwd) = env::current_dir() {
        let candidate = cwd.join("data");
        if candidate.join("notmila.db").exists() {
            return candidate;
        }
    }
    dirs::data_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("notmila")
}

pub fn run() {
    let data_dir = resolve_data_dir();
    fs::create_dir_all(&data_dir).expect("no se pudo crear la carpeta de datos");
    let upload_dir = data_dir.join("uploads");
    fs::create_dir_all(&upload_dir).expect("no se pudo crear la carpeta de archivos");
    let connection =
        db::open(&data_dir.join("notmila.db")).expect("no se pudo abrir la base de datos");
    let db = Arc::new(Mutex::new(connection));
    let (asset_base, _asset_server) = assets::start(upload_dir.clone(), db.clone());

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(AppState {
            db,
            data_dir,
            upload_dir,
            asset_base,
        })
        .invoke_handler(tauri::generate_handler![
            get_runtime_info,
            get_boards,
            get_board,
            create_board,
            update_board,
            delete_board,
            create_card,
            update_card,
            delete_card,
            duplicate_card,
            upload_path,
            upload_bytes,
            scan_folder,
            import_folder,
            link_preview,
            search,
            trash,
            restore,
            purge
        ])
        .run(tauri::generate_context!())
        .expect("error al iniciar notmila");
}
