use crate::db::{self, Card, CreateBoardInput, CreateCardInput};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value as JsonValue};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use uuid::Uuid;

const IMAGE_EXT: [&str; 8] = ["jpg", "jpeg", "png", "gif", "webp", "avif", "svg", "bmp"];
const TEXT_EXT: [&str; 4] = ["md", "markdown", "txt", "text"];
const IGNORED: [&str; 7] = [
    "node_modules",
    "__MACOSX",
    ".git",
    ".svn",
    ".DS_Store",
    "Thumbs.db",
    "desktop.ini",
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanFolder {
    pub name: String,
    pub path: String,
    pub files: usize,
    pub images: usize,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub path: String,
    pub name: String,
    pub exists: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub folders: Vec<ScanFolder>,
    pub root_files: usize,
    pub root_images: usize,
    pub total_files: usize,
    pub total_images: usize,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportOptions {
    pub path: String,
    pub board_id: String,
    #[serde(default = "default_true")]
    pub create_boards: bool,
    #[serde(default = "default_depth")]
    pub depth: u32,
    #[serde(default)]
    pub images_only: bool,
    #[serde(default = "default_max_files")]
    pub max_files: u32,
}

fn default_true() -> bool {
    true
}
fn default_depth() -> u32 {
    2
}
fn default_max_files() -> u32 {
    300
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub target_board_id: String,
    pub created_board_ids: Vec<String>,
    pub boards_created: usize,
    pub cards_created: usize,
    pub files_copied: usize,
    pub skipped: usize,
    pub truncated: bool,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Copy)]
pub struct Dimensions {
    pub width: u32,
    pub height: u32,
}

struct CopiedAsset {
    asset_id: String,
    name: String,
    size: i64,
    mime: String,
    dimensions: Option<Dimensions>,
}

struct Layout {
    x: f64,
    y: f64,
    col: usize,
    row_h: f64,
}

const CARD_W: f64 = 260.0;
const GAP: f64 = 24.0;
const COLS: usize = 4;

pub fn resolve_user_path(input: &str) -> PathBuf {
    let mut value = input.trim().to_string();
    if value.is_empty() {
        return PathBuf::new();
    }
    if value == "~" {
        if let Some(home) = dirs::home_dir() {
            value = home.to_string_lossy().to_string();
        }
    } else if let Some(rest) = value.strip_prefix("~/") {
        if let Some(home) = dirs::home_dir() {
            value = home.join(rest).to_string_lossy().to_string();
        }
    }
    let path = PathBuf::from(value);
    if path.is_absolute() {
        path
    } else {
        std::env::current_dir()
            .unwrap_or_else(|_| PathBuf::from("."))
            .join(path)
    }
}

fn is_ignored(name: &str) -> bool {
    name.starts_with('.') || IGNORED.contains(&name)
}

fn extension(path: &Path) -> String {
    path.extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_lowercase()
}

pub fn is_image_path(path: &Path) -> bool {
    IMAGE_EXT.contains(&extension(path).as_str())
}

fn is_text_path(path: &Path) -> bool {
    TEXT_EXT.contains(&extension(path).as_str())
}

fn mime_for(path: &Path) -> String {
    match extension(path).as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "pdf" => "application/pdf",
        "md" | "markdown" => "text/markdown",
        "txt" | "text" => "text/plain",
        "json" => "application/json",
        "csv" => "text/csv",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "zip" => "application/zip",
        "psd" => "image/vnd.adobe.photoshop",
        "ai" => "application/postscript",
        _ => "application/octet-stream",
    }
    .to_string()
}

fn humanize(filename: &str) -> String {
    static SEPARATORS: OnceLock<Regex> = OnceLock::new();
    let path = Path::new(filename);
    let stem = path
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or(filename);
    let separator = SEPARATORS.get_or_init(|| Regex::new(r"[-_]+").expect("regex válida"));
    let cleaned = separator.replace_all(stem, " ").trim().to_string();
    if cleaned.is_empty() {
        filename.to_string()
    } else {
        cleaned
    }
}

fn sorted_entries(dir: &Path) -> Vec<fs::DirEntry> {
    let Ok(read_dir) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut entries: Vec<fs::DirEntry> = read_dir.filter_map(|entry| entry.ok()).collect();
    entries.sort_by(|a, b| {
        a.file_name()
            .to_string_lossy()
            .to_lowercase()
            .cmp(&b.file_name().to_string_lossy().to_lowercase())
    });
    entries
}

fn walk_files(
    dir: &Path,
    depth: u32,
    limit: usize,
    images_only: bool,
) -> (Vec<PathBuf>, bool) {
    fn visit(
        current: &Path,
        level: u32,
        depth: u32,
        limit: usize,
        images_only: bool,
        files: &mut Vec<PathBuf>,
        truncated: &mut bool,
    ) {
        if files.len() >= limit {
            *truncated = true;
            return;
        }
        for entry in sorted_entries(current) {
            if files.len() >= limit {
                *truncated = true;
                return;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if is_ignored(&name) {
                continue;
            }
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            let path = entry.path();
            if file_type.is_dir() {
                if level < depth {
                    visit(
                        &path,
                        level + 1,
                        depth,
                        limit,
                        images_only,
                        files,
                        truncated,
                    );
                }
            } else if file_type.is_file() {
                if images_only && !is_image_path(&path) {
                    continue;
                }
                files.push(path);
            }
        }
    }

    let mut files = Vec::new();
    let mut truncated = false;
    visit(
        dir,
        1,
        depth,
        limit,
        images_only,
        &mut files,
        &mut truncated,
    );
    (files, truncated)
}

pub fn image_dimensions(path: &Path) -> Option<Dimensions> {
    if extension(path) == "svg" {
        return None;
    }
    imagesize::size(path)
        .ok()
        .and_then(|size| {
            let width: u32 = size.width.try_into().ok()?;
            let height: u32 = size.height.try_into().ok()?;
            Some(Dimensions { width, height })
        })
}

fn image_dimensions_from_bytes(bytes: &[u8]) -> Option<Dimensions> {
    imagesize::blob_size(bytes).ok().and_then(|size| {
        let width: u32 = size.width.try_into().ok()?;
        let height: u32 = size.height.try_into().ok()?;
        Some(Dimensions { width, height })
    })
}

fn copy_as_asset(
    conn: &db::Connection,
    upload_dir: &Path,
    file: &Path,
) -> Result<CopiedAsset, String> {
    let metadata = fs::metadata(file).map_err(|error| error.to_string())?;
    let ext = extension(file);
    let filename = format!("{}{}", Uuid::new_v4(), if ext.is_empty() { String::new() } else { format!(".{ext}") });
    let destination = upload_dir.join(&filename);
    fs::copy(file, &destination).map_err(|error| error.to_string())?;
    let original_name = file
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| filename.clone());
    let mime = mime_for(file);
    let asset = db::create_asset(
        conn,
        &filename,
        &original_name,
        &mime,
        metadata.len() as i64,
    )
    .map_err(|error| error.to_string())?;
    let dimensions = if is_image_path(file) {
        image_dimensions(file)
    } else {
        None
    };
    Ok(CopiedAsset {
        asset_id: asset.id,
        name: original_name,
        size: metadata.len() as i64,
        mime,
        dimensions,
    })
}

fn read_text(file: &Path) -> Option<String> {
    let metadata = fs::metadata(file).ok()?;
    if metadata.len() > 1_500_000 {
        return None;
    }
    let text = fs::read_to_string(file).ok()?;
    Some(text.chars().take(6000).collect())
}

pub fn scan_folder(input: &str, depth: u32) -> ScanResult {
    let resolved = resolve_user_path(input);
    let mut result = ScanResult {
        path: resolved.to_string_lossy().to_string(),
        name: resolved
            .file_name()
            .map(|value| value.to_string_lossy().to_string())
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| resolved.to_string_lossy().to_string()),
        exists: false,
        error: None,
        folders: Vec::new(),
        root_files: 0,
        root_images: 0,
        total_files: 0,
        total_images: 0,
    };
    if resolved.as_os_str().is_empty() {
        result.error = Some("Indica una ruta de carpeta.".to_string());
        return result;
    }
    match fs::metadata(&resolved) {
        Ok(metadata) if metadata.is_dir() => {}
        Ok(_) => {
            result.error = Some("La ruta no es una carpeta.".to_string());
            return result;
        }
        Err(_) => {
            result.error = Some("No se encuentra esa carpeta.".to_string());
            return result;
        }
    }
    result.exists = true;

    let (root_files, _) = walk_files(&resolved, 1, 5000, false);
    result.root_files = root_files.len();
    result.root_images = root_files.iter().filter(|path| is_image_path(path)).count();

    let depth = depth.max(1);
    for entry in sorted_entries(&resolved) {
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        let name = entry.file_name().to_string_lossy().to_string();
        if !file_type.is_dir() || is_ignored(&name) {
            continue;
        }
        let path = entry.path();
        let (files, truncated) = walk_files(&path, depth, 5000, false);
        let images = files.iter().filter(|file| is_image_path(file)).count();
        result.folders.push(ScanFolder {
            name,
            path: path.to_string_lossy().to_string(),
            files: files.len(),
            images,
            truncated,
        });
        result.total_files += files.len();
        result.total_images += images;
    }
    result
}

fn place(layout: &mut Layout, height: f64) -> (f64, f64, f64, f64) {
    if layout.col >= COLS {
        layout.col = 0;
        layout.y += layout.row_h + GAP;
        layout.row_h = 0.0;
        layout.x = 64.0;
    }
    let position = (layout.x, layout.y, CARD_W, height);
    layout.x += CARD_W + GAP;
    layout.col += 1;
    layout.row_h = layout.row_h.max(height);
    position
}

fn fresh_layout(existing: &[Card]) -> Layout {
    let mut bottom = 0.0_f64;
    for card in existing {
        bottom = bottom.max(card.y + card.h);
    }
    Layout {
        x: 64.0,
        y: if bottom > 0.0 {
            (bottom + 72.0).round()
        } else {
            64.0
        },
        col: 0,
        row_h: 0.0,
    }
}

fn image_card_data(asset: &CopiedAsset) -> JsonValue {
    let mut data = Map::new();
    data.insert("assetId".to_string(), json!(asset.asset_id));
    data.insert("caption".to_string(), json!(humanize(&asset.name)));
    data.insert("fit".to_string(), json!("cover"));
    if let Some(dimensions) = asset.dimensions {
        data.insert("naturalW".to_string(), json!(dimensions.width));
        data.insert("naturalH".to_string(), json!(dimensions.height));
    }
    JsonValue::Object(data)
}

pub fn import_folder(
    conn: &db::Connection,
    upload_dir: &Path,
    options: ImportOptions,
) -> Result<ImportResult, String> {
    let resolved = resolve_user_path(&options.path);
    if resolved.as_os_str().is_empty() {
        return Err("Indica una ruta de carpeta.".to_string());
    }
    let metadata = fs::metadata(&resolved)
        .map_err(|_| "La carpeta indicada no existe.".to_string())?;
    if !metadata.is_dir() {
        return Err("La carpeta indicada no existe.".to_string());
    }

    let depth = options.depth.clamp(1, 5);
    let max_files = options.max_files.clamp(1, 2000) as usize;
    let mut result = ImportResult {
        target_board_id: options.board_id.clone(),
        created_board_ids: Vec::new(),
        boards_created: 0,
        cards_created: 0,
        files_copied: 0,
        skipped: 0,
        truncated: false,
        warnings: Vec::new(),
    };

    let subfolders: Vec<(String, PathBuf)> = sorted_entries(&resolved)
        .into_iter()
        .filter(|entry| {
            entry
                .file_type()
                .map(|kind| kind.is_dir())
                .unwrap_or(false)
                && !is_ignored(&entry.file_name().to_string_lossy())
        })
        .map(|entry| {
            (
                entry.file_name().to_string_lossy().to_string(),
                entry.path(),
            )
        })
        .collect();

    let mut remaining = max_files;
    let existing = db::list_cards(conn, &options.board_id).map_err(|error| error.to_string())?;
    let mut layout = fresh_layout(&existing);
    let mut target = options.board_id.clone();

    // add_file se define al final del módulo para no capturar todo el estado.

    let (root_files, root_truncated) = walk_files(&resolved, 1, remaining, options.images_only);
    for file in root_files {
        add_file(conn, upload_dir, &file, &target, &mut layout, &mut remaining, &mut result);
    }
    if root_truncated {
        result.truncated = true;
    }

    for (name, path) in subfolders {
        if remaining == 0 {
            result.truncated = true;
            break;
        }
        let (found, truncated) = walk_files(&path, depth, remaining, options.images_only);
        if truncated {
            result.truncated = true;
        }
        if options.create_boards && found.is_empty() {
            continue;
        }
        let board_id = if options.create_boards {
            let board = db::create_board(
                conn,
                CreateBoardInput {
                    parent_id: Some(options.board_id.clone()),
                    title: Some(humanize(&name)),
                    color: None,
                },
            )
            .map_err(|error| error.to_string())?;
            result.boards_created += 1;
            result.created_board_ids.push(board.id.clone());
            target = board.id.clone();
            board.id
        } else {
            options.board_id.clone()
        };
        let mut folder_layout = if options.create_boards {
            fresh_layout(&[])
        } else {
            Layout {
                x: layout.x,
                y: layout.y,
                col: layout.col,
                row_h: layout.row_h,
            }
        };
        for file in found {
            add_file(conn, upload_dir, &file, &board_id, &mut folder_layout, &mut remaining, &mut result);
        }
        if !options.create_boards {
            layout = folder_layout;
        }
    }

    if options.create_boards {
        result.target_board_id = options.board_id.clone();
    } else {
        result.target_board_id = target;
    }
    Ok(result)
}

pub fn asset_dimensions_from_bytes(bytes: &[u8]) -> Option<(u32, u32)> {
    image_dimensions_from_bytes(bytes).map(|dimensions| (dimensions.width, dimensions.height))
}

#[allow(clippy::too_many_arguments)]
fn add_file(
    conn: &db::Connection,
    upload_dir: &Path,
    file: &Path,
    board_id: &str,
    layout: &mut Layout,
    remaining: &mut usize,
    result: &mut ImportResult,
) {
    if *remaining == 0 {
        result.truncated = true;
        return;
    }
    let ext = extension(file);
    let imported = (|| -> Result<(), String> {
        if IMAGE_EXT.contains(&ext.as_str()) {
            let asset = copy_as_asset(conn, upload_dir, file)?;
            let ratio = asset
                .dimensions
                .map(|dimensions| {
                    if dimensions.width > 0 {
                        dimensions.height as f64 / dimensions.width as f64
                    } else {
                        0.72
                    }
                })
                .unwrap_or(0.72);
            let height = (CARD_W * ratio).round().clamp(150.0, 360.0);
            let (x, y, w, h) = place(layout, height);
            db::create_card(
                conn,
                CreateCardInput {
                    board_id: board_id.to_string(),
                    card_type: "image".to_string(),
                    x: Some(x),
                    y: Some(y),
                    w: Some(w),
                    h: Some(h),
                    z: None,
                    data: Some(image_card_data(&asset)),
                },
            )
            .map_err(|error| error.to_string())?;
            result.cards_created += 1;
            result.files_copied += 1;
            *remaining -= 1;
            return Ok(());
        }
        if is_text_path(file) {
            if let Some(text) = read_text(file) {
                let (x, y, w, h) = place(layout, 200.0);
                let data = json!({
                    "color": "#fffdf8",
                    "text": format!("{}\n\n{}", humanize(&file.to_string_lossy()), text)
                        .chars()
                        .take(6000)
                        .collect::<String>()
                });
                db::create_card(
                    conn,
                    CreateCardInput {
                        board_id: board_id.to_string(),
                        card_type: "note".to_string(),
                        x: Some(x),
                        y: Some(y),
                        w: Some(w),
                        h: Some(h),
                        z: None,
                        data: Some(data),
                    },
                )
                .map_err(|error| error.to_string())?;
                result.cards_created += 1;
                result.files_copied += 1;
                *remaining -= 1;
                return Ok(());
            }
        }
        let asset = copy_as_asset(conn, upload_dir, file)?;
        let (x, y, w, h) = place(layout, 96.0);
        let data = json!({
            "assetId": asset.asset_id,
            "name": asset.name,
            "size": asset.size,
            "mime": asset.mime
        });
        db::create_card(
            conn,
            CreateCardInput {
                board_id: board_id.to_string(),
                card_type: "file".to_string(),
                x: Some(x),
                y: Some(y),
                w: Some(w),
                h: Some(h),
                z: None,
                data: Some(data),
            },
        )
        .map_err(|error| error.to_string())?;
        result.cards_created += 1;
        result.files_copied += 1;
        *remaining -= 1;
        Ok(())
    })();

    if imported.is_err() {
        result.skipped += 1;
        if result.warnings.len() < 5 {
            result.warnings.push(format!(
                "No se pudo importar {}",
                file.file_name()
                    .map(|value| value.to_string_lossy().to_string())
                    .unwrap_or_default()
            ));
        }
    }
}
