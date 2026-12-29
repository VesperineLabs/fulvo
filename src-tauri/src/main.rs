#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod client;
mod echo;

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde_json::{json, Value};
use std::{collections::HashMap, fs, io::Write, path::{Path, PathBuf}, sync::Mutex};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::DialogExt;
use tokio::sync::oneshot;

#[derive(Default)]
struct App {
    jar: client::Jar,
    running: Mutex<HashMap<String, oneshot::Sender<()>>>,
    saving: Mutex<()>,
}

fn data_path() -> Result<PathBuf, String> {
    if let Some(p) = std::env::var_os("FULVO_DATA") {
        return Ok(p.into());
    }
    Ok(dirs::home_dir().ok_or("Pasta do usuário não encontrada")?.join(".fulvo").join("dados.json"))
}

/// Grava num arquivo temporário e renomeia, para uma queda no meio não corromper os dados.
fn write_private(path: &Path, text: &str) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("tmp");
    let mut opt = fs::OpenOptions::new();
    opt.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut opt, 0o600);
    let mut f = opt.open(&tmp)?;
    f.write_all(text.as_bytes())?;
    f.sync_all()?;
    drop(f);
    fs::rename(tmp, path)
}

#[tauri::command(async)]
fn load_data() -> Result<Value, String> {
    let path = data_path()?;
    let read = |p: &Path| match fs::read_to_string(p) {
        Ok(t) => Ok(Some(t)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    };
    let mut text = read(&path)?;
    // O programa já se chamou Vórtice: na primeira abertura, aproveita os dados de lá sem mexer no arquivo antigo.
    if text.is_none() && std::env::var_os("FULVO_DATA").is_none() {
        if let Some(home) = dirs::home_dir() {
            text = read(&home.join(".vortice").join("dados.json"))?;
        }
    }
    Ok(json!({ "text": text, "file": path.to_string_lossy() }))
}

#[tauri::command(async)]
fn save_data(app: State<'_, App>, text: String) -> Result<(), String> {
    let _guard = app.saving.lock().unwrap_or_else(|e| e.into_inner());
    write_private(&data_path()?, &text).map_err(|e| e.to_string())
}

#[tauri::command]
async fn send_request(app: State<'_, App>, id: String, payload: client::Payload) -> Result<Value, String> {
    let (tx, rx) = oneshot::channel();
    app.running.lock().unwrap().insert(id.clone(), tx);
    let out = tokio::select! {
        out = client::send(payload, &app.jar) => out,
        _ = rx => json!({ "error": "Requisição cancelada." }),
    };
    app.running.lock().unwrap().remove(&id);
    Ok(out)
}

#[tauri::command]
fn cancel_request(app: State<'_, App>, id: String) {
    if let Some(tx) = app.running.lock().unwrap().remove(&id) {
        let _ = tx.send(());
    }
}

#[tauri::command]
fn clear_cookies(app: State<'_, App>) {
    app.jar.clear();
}

#[tauri::command]
fn copy_text(app: AppHandle, text: String) -> Result<(), String> {
    app.clipboard().write_text(text).map_err(|e| e.to_string())
}

/// Devolve false quando a pessoa cancela a janela de salvar.
#[tauri::command(async)]
fn save_file(app: AppHandle, name: String, b64: String) -> Result<bool, String> {
    let bytes = B64.decode(b64).map_err(|e| e.to_string())?;
    let Some(path) = app.dialog().file().set_file_name(name).blocking_save_file() else {
        return Ok(false);
    };
    fs::write(path.into_path().map_err(|e| e.to_string())?, bytes).map_err(|e| e.to_string())?;
    Ok(true)
}

fn main() {
    tauri::Builder::default()
        // Duas cópias abertas sobrescreveriam os dados uma da outra: a segunda só traz a primeira para a frente.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(App::default())
        .setup(|_| {
            tauri::async_runtime::spawn(echo::serve());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_data, save_data, send_request, cancel_request, clear_cookies, copy_text, save_file
        ])
        .run(tauri::generate_context!())
        .expect("falha ao abrir o Fulvo");
}
