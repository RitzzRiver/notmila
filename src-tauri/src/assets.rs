use crate::db;
use rusqlite::OptionalExtension;
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::thread;
use tiny_http::{Header, Response, Server};

pub fn start(
    upload_dir: PathBuf,
    db: Arc<Mutex<db::Connection>>,
) -> (String, thread::JoinHandle<()>) {
    let server = Server::http("127.0.0.1:0").expect("no se pudo iniciar el servidor de archivos");
    let port = server
        .server_addr()
        .to_ip()
        .map(|address| address.port())
        .unwrap_or(0);
    let base = format!("http://127.0.0.1:{port}");
    let handle = thread::spawn(move || {
        for request in server.incoming_requests() {
            let url = request.url().to_string();
            let (path, query) = url.split_once('?').unwrap_or((url.as_str(), ""));
            let mut parts = path.trim_start_matches('/').split('/');
            let kind = parts.next().unwrap_or("");
            let id = parts.next().unwrap_or("");
            if kind != "asset" || id.is_empty() {
                let _ = request.respond(Response::from_string("No encontrado").with_status_code(404));
                continue;
            }
            let asset = {
                let Ok(connection) = db.lock() else {
                    let _ = request
                        .respond(Response::from_string("Error interno").with_status_code(500));
                    continue;
                };
                connection
                    .query_row(
                        "SELECT filename, original_name, mime FROM assets WHERE id = ?1",
                        [id],
                        |row| {
                            Ok((
                                row.get::<_, String>(0)?,
                                row.get::<_, String>(1)?,
                                row.get::<_, String>(2)?,
                            ))
                        },
                    )
                    .optional()
                    .ok()
                    .flatten()
            };
            let Some((filename, original_name, mime)) = asset else {
                let _ = request.respond(Response::from_string("No encontrado").with_status_code(404));
                continue;
            };
            let file = upload_dir.join(filename);
            let Ok(bytes) = fs::read(&file) else {
                let _ = request.respond(Response::from_string("No encontrado").with_status_code(404));
                continue;
            };
            let download = query.split('&').any(|part| part == "download=1");
            let mut response = Response::from_data(bytes).with_status_code(200);
            for (name, value) in [
                ("Content-Type", mime.as_str()),
                ("Cache-Control", "public, max-age=31536000, immutable"),
                ("Access-Control-Allow-Origin", "*"),
            ] {
                if let Ok(header) = Header::from_bytes(name.as_bytes(), value.as_bytes()) {
                    response = response.with_header(header);
                }
            }
            if download {
                let safe_name = original_name.replace('"', "'");
                let disposition = format!("attachment; filename=\"{safe_name}\"");
                if let Ok(header) =
                    Header::from_bytes(b"Content-Disposition".as_slice(), disposition.as_bytes())
                {
                    response = response.with_header(header);
                }
            }
            let _ = request.respond(response);
        }
    });
    (base, handle)
}
