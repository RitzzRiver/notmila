use rusqlite::{params, params_from_iter, types::Value, OptionalExtension, Row};
pub use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as JsonValue};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};
use uuid::Uuid;

pub const BOARD_COLORS: [&str; 8] = [
    "#e2643b", "#7a9e7e", "#c9a227", "#6f86b8", "#a779b8", "#d17b8f", "#5f9ea0", "#8b8175",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Board {
    pub id: String,
    pub parent_id: Option<String>,
    pub title: String,
    pub color: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Card {
    pub id: String,
    pub board_id: String,
    #[serde(rename = "type")]
    pub card_type: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub z: f64,
    pub data: JsonValue,
    pub created_at: i64,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Asset {
    pub id: String,
    pub filename: String,
    pub original_name: String,
    pub mime: String,
    pub size: i64,
    pub created_at: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashBoard {
    #[serde(flatten)]
    pub board: Board,
    pub card_count: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashCard {
    #[serde(flatten)]
    pub card: Card,
    pub board_title: String,
}

#[derive(Debug, Serialize)]
pub struct TrashData {
    pub boards: Vec<TrashBoard>,
    pub cards: Vec<TrashCard>,
}

#[derive(Debug, Serialize)]
pub struct SearchResults {
    pub boards: Vec<Board>,
    pub cards: Vec<TrashCard>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateBoardInput {
    #[serde(default)]
    pub parent_id: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub color: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardPatch {
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub parent_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateCardInput {
    pub board_id: String,
    #[serde(rename = "type")]
    pub card_type: String,
    #[serde(default)]
    pub x: Option<f64>,
    #[serde(default)]
    pub y: Option<f64>,
    #[serde(default)]
    pub w: Option<f64>,
    #[serde(default)]
    pub h: Option<f64>,
    #[serde(default)]
    pub z: Option<f64>,
    #[serde(default)]
    pub data: Option<JsonValue>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardPatch {
    #[serde(default)]
    pub x: Option<f64>,
    #[serde(default)]
    pub y: Option<f64>,
    #[serde(default)]
    pub w: Option<f64>,
    #[serde(default)]
    pub h: Option<f64>,
    #[serde(default)]
    pub z: Option<f64>,
    #[serde(default)]
    pub data: Option<JsonValue>,
    #[serde(default)]
    pub board_id: Option<String>,
}

pub const CARD_TYPES: [&str; 9] = [
    "note", "heading", "todo", "image", "link", "file", "color", "board", "section",
];

pub fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn open(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open(path)?;
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA foreign_keys = ON;
         CREATE TABLE IF NOT EXISTS boards (
           id TEXT PRIMARY KEY,
           parent_id TEXT REFERENCES boards(id) ON DELETE CASCADE,
           title TEXT NOT NULL,
           color TEXT NOT NULL DEFAULT '#e7e1d5',
           created_at INTEGER NOT NULL,
           updated_at INTEGER NOT NULL,
           deleted_at INTEGER
         );
         CREATE INDEX IF NOT EXISTS idx_boards_parent ON boards(parent_id);
         CREATE TABLE IF NOT EXISTS cards (
           id TEXT PRIMARY KEY,
           board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
           type TEXT NOT NULL,
           x REAL NOT NULL,
           y REAL NOT NULL,
           w REAL NOT NULL,
           h REAL NOT NULL,
           z REAL NOT NULL DEFAULT 0,
           data TEXT NOT NULL DEFAULT '{}',
           created_at INTEGER NOT NULL,
           updated_at INTEGER NOT NULL,
           deleted_at INTEGER
         );
         CREATE INDEX IF NOT EXISTS idx_cards_board ON cards(board_id);
         CREATE TABLE IF NOT EXISTS assets (
           id TEXT PRIMARY KEY,
           filename TEXT NOT NULL,
           original_name TEXT NOT NULL,
           mime TEXT NOT NULL,
           size INTEGER NOT NULL,
           created_at INTEGER NOT NULL
         );",
    )?;
    if count_boards(&conn)? == 0 {
        seed(&conn)?;
    }
    Ok(conn)
}

fn map_board(row: &Row) -> rusqlite::Result<Board> {
    Ok(Board {
        id: row.get("id")?,
        parent_id: row.get("parent_id")?,
        title: row.get("title")?,
        color: row.get("color")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
        deleted_at: row.get("deleted_at")?,
    })
}

fn map_card(row: &Row) -> rusqlite::Result<Card> {
    let raw: String = row.get("data")?;
    let data = serde_json::from_str(&raw).unwrap_or_else(|_| json!({}));
    Ok(Card {
        id: row.get("id")?,
        board_id: row.get("board_id")?,
        card_type: row.get("type")?,
        x: row.get("x")?,
        y: row.get("y")?,
        w: row.get("w")?,
        h: row.get("h")?,
        z: row.get("z")?,
        data,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
        deleted_at: row.get("deleted_at")?,
    })
}

pub fn list_boards(conn: &Connection) -> rusqlite::Result<Vec<Board>> {
    let mut stmt =
        conn.prepare("SELECT * FROM boards WHERE deleted_at IS NULL ORDER BY created_at ASC")?;
    let rows = stmt.query_map([], map_board)?;
    rows.collect()
}

pub fn get_board(conn: &Connection, id: &str) -> rusqlite::Result<Option<Board>> {
    conn.query_row(
        "SELECT * FROM boards WHERE id = ?1 AND deleted_at IS NULL",
        [id],
        map_board,
    )
    .optional()
}

pub fn board_path(conn: &Connection, id: &str) -> rusqlite::Result<Vec<Board>> {
    let mut chain: Vec<Board> = Vec::new();
    let mut current = Some(id.to_string());
    let mut guard = 0;
    while let Some(board_id) = current {
        if guard >= 100 {
            break;
        }
        guard += 1;
        let row: Option<Board> = conn
            .query_row("SELECT * FROM boards WHERE id = ?1", [&board_id], map_board)
            .optional()?;
        match row {
            Some(board) => {
                current = board.parent_id.clone();
                chain.insert(0, board);
            }
            None => break,
        }
    }
    Ok(chain)
}

pub fn create_board(conn: &Connection, input: CreateBoardInput) -> rusqlite::Result<Board> {
    let id = Uuid::new_v4().to_string();
    let ts = now();
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM boards", [], |row| row.get(0))?;
    let color = input
        .color
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| BOARD_COLORS[(count as usize) % BOARD_COLORS.len()].to_string());
    let title = input
        .title
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "Board sin título".to_string());
    conn.execute(
        "INSERT INTO boards (id, parent_id, title, color, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?5)",
        params![id, input.parent_id, title, color, ts],
    )?;
    Ok(get_board(conn, &id)?.expect("board recién creada"))
}

pub fn update_board(
    conn: &Connection,
    id: &str,
    patch: BoardPatch,
) -> rusqlite::Result<Option<Board>> {
    let Some(board) = get_board(conn, id)? else {
        return Ok(None);
    };
    let title = match patch.title {
        Some(value) => {
            let trimmed: String = value.trim().chars().take(200).collect();
            if trimmed.is_empty() {
                "Sin título".to_string()
            } else {
                trimmed
            }
        }
        None => board.title.clone(),
    };
    let color = patch.color.unwrap_or_else(|| board.color.clone());
    let parent_id = patch.parent_id.or_else(|| board.parent_id.clone());
    if parent_id.as_deref() == Some(id) {
        return Ok(Some(board));
    }
    conn.execute(
        "UPDATE boards SET title = ?1, color = ?2, parent_id = ?3, updated_at = ?4 WHERE id = ?5",
        params![title, color, parent_id, now(), id],
    )?;
    get_board(conn, id)
}

pub fn delete_board(conn: &mut Connection, id: &str) -> rusqlite::Result<bool> {
    let ts = now();
    let tx = conn.transaction()?;
    let changed = tx.execute(
        "WITH RECURSIVE tree(id) AS (
           SELECT id FROM boards WHERE id = ?1
           UNION ALL
           SELECT b.id FROM boards b JOIN tree t ON b.parent_id = t.id
         )
         UPDATE boards SET deleted_at = ?2 WHERE id IN (SELECT id FROM tree) AND deleted_at IS NULL",
        params![id, ts],
    )?;
    if changed == 0 {
        tx.rollback()?;
        return Ok(false);
    }
    tx.execute(
        "WITH RECURSIVE tree(id) AS (
           SELECT id FROM boards WHERE id = ?1
           UNION ALL
           SELECT b.id FROM boards b JOIN tree t ON b.parent_id = t.id
         )
         UPDATE cards SET deleted_at = ?2, updated_at = ?2
         WHERE type = 'board' AND deleted_at IS NULL
           AND json_extract(data, '$.boardId') IN (SELECT id FROM tree)",
        params![id, ts],
    )?;
    tx.commit()?;
    Ok(true)
}

pub fn restore_board(conn: &mut Connection, id: &str) -> rusqlite::Result<bool> {
    let ts = now();
    let tx = conn.transaction()?;
    let changed = tx.execute(
        "WITH RECURSIVE
           up(id) AS (
             SELECT id FROM boards WHERE id = ?1
             UNION
             SELECT b.parent_id FROM boards b JOIN up ON b.id = up.id WHERE b.parent_id IS NOT NULL
           ),
           down(id) AS (
             SELECT id FROM boards WHERE id = ?1
             UNION
             SELECT b.id FROM boards b JOIN down ON b.parent_id = down.id
           )
         UPDATE boards SET deleted_at = NULL
         WHERE id IN (SELECT id FROM up) OR id IN (SELECT id FROM down)",
        params![id],
    )?;
    if changed == 0 {
        tx.rollback()?;
        return Ok(false);
    }
    tx.execute(
        "WITH RECURSIVE
           up(id) AS (
             SELECT id FROM boards WHERE id = ?1
             UNION
             SELECT b.parent_id FROM boards b JOIN up ON b.id = up.id WHERE b.parent_id IS NOT NULL
           ),
           down(id) AS (
             SELECT id FROM boards WHERE id = ?1
             UNION
             SELECT b.id FROM boards b JOIN down ON b.parent_id = down.id
           )
         UPDATE cards SET deleted_at = NULL, updated_at = ?2
         WHERE type = 'board' AND deleted_at IS NOT NULL
           AND json_extract(data, '$.boardId') IN (SELECT id FROM up UNION SELECT id FROM down)",
        params![id, ts],
    )?;
    tx.commit()?;
    Ok(true)
}

pub fn purge_board(conn: &mut Connection, id: &str) -> rusqlite::Result<bool> {
    let tx = conn.transaction()?;
    tx.execute(
        "WITH RECURSIVE tree(id) AS (
           SELECT id FROM boards WHERE id = ?1
           UNION ALL
           SELECT b.id FROM boards b JOIN tree t ON b.parent_id = t.id
         )
         DELETE FROM cards
         WHERE type = 'board' AND json_extract(data, '$.boardId') IN (SELECT id FROM tree)",
        params![id],
    )?;
    let changed = tx.execute(
        "WITH RECURSIVE tree(id) AS (
           SELECT id FROM boards WHERE id = ?1
           UNION ALL
           SELECT b.id FROM boards b JOIN tree t ON b.parent_id = t.id
         )
         DELETE FROM boards WHERE id IN (SELECT id FROM tree)",
        params![id],
    )?;
    tx.commit()?;
    Ok(changed > 0)
}

pub fn list_cards(conn: &Connection, board_id: &str) -> rusqlite::Result<Vec<Card>> {
    let mut stmt = conn.prepare(
        "SELECT * FROM cards WHERE board_id = ?1 AND deleted_at IS NULL
         ORDER BY z ASC, created_at ASC",
    )?;
    let rows = stmt.query_map([board_id], map_card)?;
    rows.collect()
}

pub fn get_card(conn: &Connection, id: &str) -> rusqlite::Result<Option<Card>> {
    conn.query_row("SELECT * FROM cards WHERE id = ?1", [id], map_card)
        .optional()
}

pub fn next_z(conn: &Connection, board_id: &str) -> rusqlite::Result<f64> {
    let z: f64 = conn.query_row(
        "SELECT COALESCE(MAX(z), 0) FROM cards WHERE board_id = ?1",
        [board_id],
        |row| row.get(0),
    )?;
    Ok(z + 1.0)
}

pub fn create_card(conn: &Connection, input: CreateCardInput) -> rusqlite::Result<Card> {
    let id = Uuid::new_v4().to_string();
    let ts = now();
    let z = match input.z {
        Some(value) if value.is_finite() => value,
        _ => next_z(conn, &input.board_id)?,
    };
    let data = input.data.unwrap_or_else(|| json!({}));
    let data = if data.is_object() { data } else { json!({}) };
    conn.execute(
        "INSERT INTO cards (id, board_id, type, x, y, w, h, z, data, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)",
        params![
            id,
            input.board_id,
            input.card_type,
            input.x.unwrap_or(0.0).round() as i64,
            input.y.unwrap_or(0.0).round() as i64,
            input.w.unwrap_or(280.0).round() as i64,
            input.h.unwrap_or(180.0).round() as i64,
            z,
            serde_json::to_string(&data).unwrap_or_else(|_| "{}".to_string()),
            ts
        ],
    )?;
    Ok(get_card(conn, &id)?.expect("tarjeta recién creada"))
}

pub fn update_card(
    conn: &Connection,
    id: &str,
    patch: CardPatch,
) -> rusqlite::Result<Option<Card>> {
    let Some(card) = get_card(conn, id)? else {
        return Ok(None);
    };
    let target_board_id = match patch.board_id {
        Some(value) if value != card.board_id => Some(value),
        _ => None,
    };
    if let Some(ref board_id) = target_board_id {
        if get_board(conn, board_id)?.is_none() {
            return Ok(None);
        }
    }
    let mut fields: Vec<String> = Vec::new();
    let mut values: Vec<Value> = Vec::new();
    for (key, value) in [
        ("x", patch.x),
        ("y", patch.y),
        ("w", patch.w),
        ("h", patch.h),
        ("z", patch.z),
    ] {
        if let Some(number) = value {
            if number.is_finite() {
                fields.push(format!("{key} = ?"));
                values.push(Value::Integer(number.round() as i64));
            }
        }
    }
    if let Some(ref board_id) = target_board_id {
        fields.push("board_id = ?".to_string());
        values.push(Value::Text(board_id.clone()));
        if patch.z.is_none() {
            fields.push("z = ?".to_string());
            values.push(Value::Real(next_z(conn, board_id)?));
        }
    }
    if let Some(data) = patch.data {
        if data.is_object() {
            fields.push("data = ?".to_string());
            values.push(Value::Text(serde_json::to_string(&data).unwrap_or_else(
                |_| "{}".to_string(),
            )));
        }
    }
    if fields.is_empty() {
        return Ok(Some(card));
    }
    fields.push("updated_at = ?".to_string());
    values.push(Value::Integer(now()));
    values.push(Value::Text(id.to_string()));
    let sql = format!(
        "UPDATE cards SET {} WHERE id = ?",
        fields.join(", ")
    );
    conn.execute(&sql, params_from_iter(values))?;
    get_card(conn, id)
}

pub fn delete_card(conn: &Connection, id: &str) -> rusqlite::Result<bool> {
    let changed = conn.execute(
        "UPDATE cards SET deleted_at = ?1 WHERE id = ?2 AND deleted_at IS NULL",
        params![now(), id],
    )?;
    Ok(changed > 0)
}

pub fn restore_card(conn: &mut Connection, id: &str) -> rusqlite::Result<Option<Card>> {
    let Some(card) = get_card(conn, id)? else {
        return Ok(None);
    };
    conn.execute("UPDATE cards SET deleted_at = NULL WHERE id = ?1", [id])?;
    restore_board(conn, &card.board_id)?;
    get_card(conn, id)
}

pub fn purge_card(conn: &Connection, id: &str) -> rusqlite::Result<bool> {
    let changed = conn.execute("DELETE FROM cards WHERE id = ?1", [id])?;
    Ok(changed > 0)
}

pub fn duplicate_card(conn: &Connection, id: &str) -> rusqlite::Result<Option<Card>> {
    let Some(card) = get_card(conn, id)? else {
        return Ok(None);
    };
    let duplicated = create_card(
        conn,
        CreateCardInput {
            board_id: card.board_id,
            card_type: card.card_type,
            x: Some(card.x + 28.0),
            y: Some(card.y + 28.0),
            w: Some(card.w),
            h: Some(card.h),
            z: None,
            data: Some(card.data),
        },
    )?;
    Ok(Some(duplicated))
}

pub fn list_trash(conn: &Connection) -> rusqlite::Result<TrashData> {
    let mut stmt =
        conn.prepare("SELECT * FROM boards WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC")?;
    let board_rows = stmt.query_map([], map_board)?.collect::<rusqlite::Result<Vec<_>>>()?;
    let mut boards = Vec::with_capacity(board_rows.len());
    for board in board_rows {
        let count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM cards WHERE board_id = ?1 AND deleted_at IS NULL",
            [&board.id],
            |row| row.get(0),
        )?;
        boards.push(TrashBoard {
            board,
            card_count: count,
        });
    }
    let mut card_stmt = conn.prepare(
        "SELECT c.*, b.title AS board_title FROM cards c
         JOIN boards b ON b.id = c.board_id
         WHERE c.deleted_at IS NOT NULL ORDER BY c.deleted_at DESC",
    )?;
    let cards = card_stmt
        .query_map([], |row| {
            Ok(TrashCard {
                card: map_card(row)?,
                board_title: row.get("board_title")?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(TrashData { boards, cards })
}

pub fn search_all(conn: &Connection, query: &str) -> rusqlite::Result<SearchResults> {
    let cleaned: String = query
        .chars()
        .filter(|ch| *ch != '%' && *ch != '_')
        .collect();
    let pattern = format!("%{cleaned}%");
    let mut board_stmt = conn.prepare(
        "SELECT * FROM boards WHERE deleted_at IS NULL AND title LIKE ?1 COLLATE NOCASE
         ORDER BY updated_at DESC LIMIT 12",
    )?;
    let boards = board_stmt
        .query_map([&pattern], map_board)?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut card_stmt = conn.prepare(
        "SELECT c.*, b.title AS board_title FROM cards c
         JOIN boards b ON b.id = c.board_id
         WHERE c.deleted_at IS NULL AND b.deleted_at IS NULL AND c.data LIKE ?1 COLLATE NOCASE
         ORDER BY c.updated_at DESC LIMIT 40",
    )?;
    let cards = card_stmt
        .query_map([&pattern], |row| {
            Ok(TrashCard {
                card: map_card(row)?,
                board_title: row.get("board_title")?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(SearchResults { boards, cards })
}

pub fn create_asset(
    conn: &Connection,
    filename: &str,
    original_name: &str,
    mime: &str,
    size: i64,
) -> rusqlite::Result<Asset> {
    let id = Uuid::new_v4().to_string();
    let ts = now();
    conn.execute(
        "INSERT INTO assets (id, filename, original_name, mime, size, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![id, filename, original_name, mime, size, ts],
    )?;
    Ok(Asset {
        id,
        filename: filename.to_string(),
        original_name: original_name.to_string(),
        mime: mime.to_string(),
        size,
        created_at: ts,
    })
}

pub fn count_boards(conn: &Connection) -> rusqlite::Result<i64> {
    conn.query_row("SELECT COUNT(*) FROM boards", [], |row| row.get(0))
}

fn seed(conn: &Connection) -> rusqlite::Result<()> {
    let root = create_board(
        conn,
        CreateBoardInput {
            parent_id: None,
            title: Some("Mi espacio".to_string()),
            color: Some("#2f3a34".to_string()),
        },
    )?;
    let refs = create_board(
        conn,
        CreateBoardInput {
            parent_id: Some(root.id.clone()),
            title: Some("Referencias".to_string()),
            color: Some("#7a9e7e".to_string()),
        },
    )?;
    let mood = create_board(
        conn,
        CreateBoardInput {
            parent_id: Some(root.id.clone()),
            title: Some("Moodboard otoño".to_string()),
            color: Some("#e2643b".to_string()),
        },
    )?;

    let card = |board_id: &str, card_type: &str, x: f64, y: f64, w: f64, h: f64, data: JsonValue| {
        create_card(
            conn,
            CreateCardInput {
                board_id: board_id.to_string(),
                card_type: card_type.to_string(),
                x: Some(x),
                y: Some(y),
                w: Some(w),
                h: Some(h),
                z: None,
                data: Some(data),
            },
        )
    };

    card(
        &root.id,
        "heading",
        80.0,
        48.0,
        640.0,
        92.0,
        json!({ "text": "Tu espacio creativo" }),
    )?;
    card(
        &root.id,
        "note",
        80.0,
        176.0,
        300.0,
        220.0,
        json!({
            "color": "#fff3c4",
            "text": "Arrastra notas, suelta imágenes o pega enlaces sobre el lienzo.\n\nDoble clic en el fondo para crear una nota rápida."
        }),
    )?;
    card(
        &root.id,
        "todo",
        410.0,
        176.0,
        300.0,
        240.0,
        json!({
            "title": "Primeros pasos",
            "items": [
                { "id": Uuid::new_v4().to_string(), "text": "Crear una sub-board", "done": false },
                { "id": Uuid::new_v4().to_string(), "text": "Importar una carpeta", "done": false },
                { "id": Uuid::new_v4().to_string(), "text": "Soltar imágenes en el lienzo", "done": false }
            ]
        }),
    )?;
    card(
        &root.id,
        "section",
        750.0,
        150.0,
        540.0,
        420.0,
        json!({ "title": "Paleta y referencias", "color": "#f3e9df" }),
    )?;
    card(
        &root.id,
        "color",
        790.0,
        222.0,
        190.0,
        160.0,
        json!({ "color": "#e2643b", "label": "Terracota" }),
    )?;
    card(
        &root.id,
        "color",
        1000.0,
        222.0,
        190.0,
        160.0,
        json!({ "color": "#7a9e7e", "label": "Salvia" }),
    )?;
    card(
        &root.id,
        "link",
        790.0,
        404.0,
        400.0,
        122.0,
        json!({
            "url": "https://milanote.com",
            "title": "Milanote",
            "description": "La inspiración detrás de notmila"
        }),
    )?;
    card(
        &root.id,
        "board",
        80.0,
        436.0,
        270.0,
        130.0,
        json!({ "boardId": refs.id }),
    )?;
    card(
        &root.id,
        "board",
        380.0,
        436.0,
        270.0,
        130.0,
        json!({ "boardId": mood.id }),
    )?;
    card(
        &refs.id,
        "heading",
        80.0,
        52.0,
        560.0,
        86.0,
        json!({ "text": "Referencias" }),
    )?;
    card(
        &refs.id,
        "note",
        80.0,
        170.0,
        340.0,
        200.0,
        json!({
            "color": "#ddf2e4",
            "text": "Guarda aquí lo que te inspire: imágenes, enlaces, colores y notas.\n\nCrea más sub-boards desde el menú de la barra lateral."
        }),
    )?;
    Ok(())
}
