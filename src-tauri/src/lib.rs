mod backup;
mod crypto;
mod local_fs;
mod model;
mod server_backup;
mod sftp;
mod ssh;
mod vault;

use backup::ImportReport;
use model::{now, Server, ServerSummary};
use server_backup::{BackupEvent, BackupFsEntry, ServerBackupOptions, ServerInspectInfo};
use sftp::{SftpEntry, SftpManager, TransferProgress};
use ssh::{SshEvent, SshManager};
use std::path::Path;
use std::sync::{Arc, Mutex};
use tauri::ipc::Channel;
use tauri::{Manager, State};
use vault::Vault;

struct AppState {
    vault: Mutex<Vault>,
    ssh: Arc<SshManager>,
    sftp: Arc<SftpManager>,
}

fn with_vault<T>(state: &State<'_, AppState>, f: impl FnOnce(&Vault) -> Result<T, String>) -> Result<T, String> {
    let v = state.vault.lock().map_err(|_| "Внутренняя ошибка".to_string())?;
    f(&v)
}

fn with_vault_mut<T>(
    state: &State<'_, AppState>,
    f: impl FnOnce(&mut Vault) -> Result<T, String>,
) -> Result<T, String> {
    let mut v = state.vault.lock().map_err(|_| "Внутренняя ошибка".to_string())?;
    f(&mut v)
}

/* ---------------- Vault ---------------- */

#[tauri::command]
fn vault_status(state: State<'_, AppState>) -> Result<String, String> {
    with_vault(&state, |v| Ok(v.status().to_string()))
}

#[tauri::command]
fn vault_create(state: State<'_, AppState>, password: String) -> Result<(), String> {
    with_vault_mut(&state, |v| v.create(&password))
}

#[tauri::command]
fn vault_unlock(state: State<'_, AppState>, password: String) -> Result<(), String> {
    with_vault_mut(&state, |v| v.unlock(&password))
}

#[tauri::command]
async fn vault_lock(state: State<'_, AppState>) -> Result<(), String> {
    state.ssh.disconnect_all();
    state.sftp.disconnect_all().await;
    with_vault_mut(&state, |v| {
        v.lock();
        Ok(())
    })
}

#[tauri::command]
fn vault_change_password(
    state: State<'_, AppState>,
    old_password: String,
    new_password: String,
) -> Result<(), String> {
    with_vault_mut(&state, |v| v.change_password(&old_password, &new_password))
}

/* ---------------- Servers ---------------- */

#[tauri::command]
fn servers_list(state: State<'_, AppState>) -> Result<Vec<ServerSummary>, String> {
    with_vault(&state, |v| {
        Ok(v.data()?.servers.iter().map(ServerSummary::from).collect())
    })
}

#[tauri::command]
fn server_get(state: State<'_, AppState>, id: String) -> Result<Server, String> {
    with_vault(&state, |v| {
        v.data()?
            .servers
            .iter()
            .find(|s| s.id == id)
            .cloned()
            .ok_or_else(|| "Сервер не найден".into())
    })
}

#[tauri::command]
fn server_save(state: State<'_, AppState>, mut server: Server) -> Result<ServerSummary, String> {
    server.normalize();
    if server.host.is_empty() {
        return Err("Укажите адрес сервера".into());
    }
    if server.username.is_empty() {
        return Err("Укажите имя пользователя".into());
    }
    if server.port == 0 {
        return Err("Некорректный порт".into());
    }

    with_vault_mut(&state, |v| {
        let ts = now();
        let summary = {
            let data = v.data_mut()?;
            if server.id.is_empty() {
                server.id = uuid::Uuid::new_v4().to_string();
                server.created_at = ts;
                server.updated_at = ts;
                let sum = ServerSummary::from(&server);
                data.servers.push(server);
                sum
            } else if let Some(existing) = data.servers.iter_mut().find(|s| s.id == server.id) {
                server.created_at = existing.created_at;
                server.last_connected = existing.last_connected;
                server.updated_at = ts;
                let sum = ServerSummary::from(&server);
                *existing = server;
                sum
            } else {
                server.created_at = ts;
                server.updated_at = ts;
                let sum = ServerSummary::from(&server);
                data.servers.push(server);
                sum
            }
        };
        v.save()?;
        Ok(summary)
    })
}

#[tauri::command]
fn server_delete(state: State<'_, AppState>, id: String) -> Result<(), String> {
    with_vault_mut(&state, |v| {
        {
            let data = v.data_mut()?;
            let before = data.servers.len();
            data.servers.retain(|s| s.id != id);
            if data.servers.len() == before {
                return Err("Сервер не найден".into());
            }
        }
        v.save()
    })
}

#[tauri::command]
fn server_duplicate(state: State<'_, AppState>, id: String) -> Result<ServerSummary, String> {
    with_vault_mut(&state, |v| {
        let summary = {
            let data = v.data_mut()?;
            let mut copy = data
                .servers
                .iter()
                .find(|s| s.id == id)
                .cloned()
                .ok_or_else(|| "Сервер не найден".to_string())?;
            let ts = now();
            copy.id = uuid::Uuid::new_v4().to_string();
            copy.name = if copy.name.is_empty() {
                format!("{} (копия)", copy.host)
            } else {
                format!("{} (копия)", copy.name)
            };
            copy.created_at = ts;
            copy.updated_at = ts;
            copy.last_connected = None;
            let sum = ServerSummary::from(&copy);
            data.servers.push(copy);
            sum
        };
        v.save()?;
        Ok(summary)
    })
}

#[tauri::command]
fn known_host_forget(state: State<'_, AppState>, id: String) -> Result<(), String> {
    with_vault_mut(&state, |v| {
        let key_id = {
            let data = v.data()?;
            data.servers
                .iter()
                .find(|s| s.id == id)
                .map(|s| s.host_key_id())
                .ok_or_else(|| "Сервер не найден".to_string())?
        };
        v.data_mut()?.known_hosts.remove(&key_id);
        v.save()
    })
}

/* ---------------- Command History ---------------- */

const MAX_HISTORY: usize = 500;

#[tauri::command]
fn history_list(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    with_vault(&state, |v| Ok(v.data()?.command_history.clone()))
}

#[tauri::command]
fn history_add(state: State<'_, AppState>, command: String) -> Result<Vec<String>, String> {
    let cmd = command.trim().to_string();
    if cmd.chars().count() < 2 || cmd.len() > 1000 {
        return with_vault(&state, |v| Ok(v.data()?.command_history.clone()));
    }
    with_vault_mut(&state, |v| {
        let hist = &mut v.data_mut()?.command_history;
        hist.retain(|c| c != &cmd);
        hist.insert(0, cmd);
        hist.truncate(MAX_HISTORY);
        let out = hist.clone();
        v.save()?;
        Ok(out)
    })
}

#[tauri::command]
fn history_remove(state: State<'_, AppState>, command: String) -> Result<Vec<String>, String> {
    with_vault_mut(&state, |v| {
        let hist = &mut v.data_mut()?.command_history;
        hist.retain(|c| c != &command);
        let out = hist.clone();
        v.save()?;
        Ok(out)
    })
}

/* ---------------- Files ---------------- */

#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| format!("Не удалось прочитать файл: {e}"))
}

/* ---------------- Backup ---------------- */

#[tauri::command]
fn backup_export(
    state: State<'_, AppState>,
    path: String,
    password: String,
    include_secrets: bool,
) -> Result<usize, String> {
    with_vault(&state, |v| {
        backup::export(v.data()?, Path::new(&path), &password, include_secrets)
    })
}

#[tauri::command]
fn backup_import(
    state: State<'_, AppState>,
    path: String,
    password: String,
    mode: String,
) -> Result<ImportReport, String> {
    with_vault_mut(&state, |v| {
        let report = backup::import(v.data_mut()?, Path::new(&path), &password, &mode)?;
        v.save()?;
        Ok(report)
    })
}

/* ---------------- SSH ---------------- */

#[tauri::command]
async fn ssh_connect(
    state: State<'_, AppState>,
    session_id: String,
    server_id: String,
    cols: u32,
    rows: u32,
    on_event: Channel<SshEvent>,
    password: Option<String>,
) -> Result<(), String> {
    let (server, expected_fp) = {
        let v = state.vault.lock().map_err(|_| "Внутренняя ошибка".to_string())?;
        let data = v.data()?;
        let srv = data
            .servers
            .iter()
            .find(|s| s.id == server_id)
            .cloned()
            .ok_or_else(|| "Сервер не найден".to_string())?;
        let fp = data.known_hosts.get(&srv.host_key_id()).cloned();
        (srv, fp)
    };

    let host_key_id = server.host_key_id();
    let new_fp = ssh::connect_session(
        state.ssh.clone(),
        session_id,
        server,
        expected_fp,
        password,
        cols,
        rows,
        on_event,
    )
    .await?;

    // Сохраняем отпечаток ключа (TOFU) и время последнего подключения
    if let Ok(mut v) = state.vault.lock() {
        if let Ok(data) = v.data_mut() {
            if let Some(fp) = new_fp {
                data.known_hosts.insert(host_key_id, fp);
            }
            if let Some(srv) = data.servers.iter_mut().find(|s| s.id == server_id) {
                srv.last_connected = Some(now());
            }
            let _ = v.save();
        }
    }

    Ok(())
}

#[tauri::command]
fn ssh_write(state: State<'_, AppState>, session_id: String, data: String) -> Result<(), String> {
    state.ssh.send_write(&session_id, data.into_bytes())
}

#[tauri::command]
fn ssh_resize(state: State<'_, AppState>, session_id: String, cols: u32, rows: u32) -> Result<(), String> {
    state.ssh.send_resize(&session_id, cols, rows)
}

#[tauri::command]
fn ssh_disconnect(state: State<'_, AppState>, session_id: String) {
    state.ssh.disconnect(&session_id);
}

/* ---------------- SFTP ---------------- */

#[tauri::command]
async fn sftp_connect(
    state: State<'_, AppState>,
    session_id: String,
    server_id: String,
    password: Option<String>,
) -> Result<String, String> {
    let (server, expected_fp) = {
        let v = state.vault.lock().map_err(|_| "Внутренняя ошибка".to_string())?;
        let data = v.data()?;
        let srv = data
            .servers
            .iter()
            .find(|s| s.id == server_id)
            .cloned()
            .ok_or_else(|| "Сервер не найден".to_string())?;
        let fp = data.known_hosts.get(&srv.host_key_id()).cloned();
        (srv, fp)
    };

    let host_key_id = server.host_key_id();
    let (initial_path, new_fp) = state
        .sftp
        .connect(session_id, server, expected_fp, password)
        .await?;

    if let Ok(mut v) = state.vault.lock() {
        if let Ok(data) = v.data_mut() {
            if let Some(fp) = new_fp {
                data.known_hosts.insert(host_key_id, fp);
            }
            if let Some(srv) = data.servers.iter_mut().find(|s| s.id == server_id) {
                srv.last_connected = Some(now());
            }
            let _ = v.save();
        }
    }

    Ok(initial_path)
}

#[tauri::command]
async fn sftp_disconnect(state: State<'_, AppState>, session_id: String) -> Result<(), String> {
    state.sftp.disconnect(&session_id).await;
    Ok(())
}

#[tauri::command]
async fn sftp_list(
    state: State<'_, AppState>,
    session_id: String,
    path: String,
) -> Result<(String, Vec<SftpEntry>), String> {
    state.sftp.list_dir(&session_id, &path).await
}

#[tauri::command]
async fn sftp_mkdir(
    state: State<'_, AppState>,
    session_id: String,
    path: String,
) -> Result<(), String> {
    state.sftp.mkdir(&session_id, &path).await
}

#[tauri::command]
async fn sftp_rename(
    state: State<'_, AppState>,
    session_id: String,
    old_path: String,
    new_path: String,
) -> Result<(), String> {
    state.sftp.rename(&session_id, &old_path, &new_path).await
}

#[tauri::command]
async fn sftp_delete(
    state: State<'_, AppState>,
    session_id: String,
    path: String,
    is_dir: bool,
) -> Result<(), String> {
    state.sftp.delete(&session_id, &path, is_dir).await
}

#[tauri::command]
async fn sftp_download(
    state: State<'_, AppState>,
    session_id: String,
    remote_path: String,
    local_path: String,
    on_progress: Channel<TransferProgress>,
) -> Result<(), String> {
    state
        .sftp
        .download(&session_id, &remote_path, &local_path, on_progress)
        .await
}

#[tauri::command]
async fn sftp_upload(
    state: State<'_, AppState>,
    session_id: String,
    local_path: String,
    remote_path: String,
    on_progress: Channel<TransferProgress>,
) -> Result<(), String> {
    state
        .sftp
        .upload(&session_id, &local_path, &remote_path, on_progress)
        .await
}

/* ---------------- Local FS (for dual-pane SFTP) ---------------- */

#[tauri::command]
fn local_home() -> String {
    local_fs::home_dir()
}

#[tauri::command]
fn local_drives() -> Vec<String> {
    local_fs::list_drives()
}

#[tauri::command]
fn local_parent(path: String) -> String {
    local_fs::parent_path(&path)
}

#[tauri::command]
fn local_list(path: String) -> Result<(String, Vec<SftpEntry>), String> {
    local_fs::list_dir(&path)
}

#[tauri::command]
fn local_mkdir(path: String) -> Result<(), String> {
    local_fs::mkdir(&path)
}

#[tauri::command]
fn local_rename(old_path: String, new_path: String) -> Result<(), String> {
    local_fs::rename(&old_path, &new_path)
}

#[tauri::command]
fn local_delete(path: String, is_dir: bool) -> Result<(), String> {
    local_fs::delete(&path, is_dir)
}

/* ---------------- Server Backup ---------------- */

fn load_server_and_fp(state: &State<'_, AppState>, server_id: &str) -> Result<(Server, Option<String>), String> {
    let v = state.vault.lock().map_err(|_| "Внутренняя ошибка".to_string())?;
    let data = v.data()?;
    let srv = data
        .servers
        .iter()
        .find(|s| s.id == server_id)
        .cloned()
        .ok_or_else(|| "Сервер не найден".to_string())?;
    let fp = data.known_hosts.get(&srv.host_key_id()).cloned();
    Ok((srv, fp))
}

fn save_tofu_fp(state: &State<'_, AppState>, host_key_id: String, new_fp: Option<String>) {
    if let Some(fp) = new_fp {
        if let Ok(mut v) = state.vault.lock() {
            if let Ok(data) = v.data_mut() {
                data.known_hosts.insert(host_key_id, fp);
                let _ = v.save();
            }
        }
    }
}

#[tauri::command]
async fn server_backup_inspect(
    state: State<'_, AppState>,
    server_id: String,
    password: Option<String>,
) -> Result<ServerInspectInfo, String> {
    let (srv, fp) = load_server_and_fp(&state, &server_id)?;
    let key_id = srv.host_key_id();
    let (info, new_fp) = server_backup::inspect(srv, fp, password).await?;
    save_tofu_fp(&state, key_id, new_fp);
    Ok(info)
}

#[tauri::command]
async fn server_backup_list_dir(
    state: State<'_, AppState>,
    server_id: String,
    path: String,
    password: Option<String>,
) -> Result<Vec<BackupFsEntry>, String> {
    let (srv, fp) = load_server_and_fp(&state, &server_id)?;
    let key_id = srv.host_key_id();
    let (entries, new_fp) = server_backup::list_dir(srv, fp, password, path).await?;
    save_tofu_fp(&state, key_id, new_fp);
    Ok(entries)
}

#[tauri::command]
fn server_backup_is_encrypted(local_path: String) -> Result<bool, String> {
    server_backup::is_encrypted_file(&local_path)
}

#[tauri::command]
async fn server_backup_create(
    state: State<'_, AppState>,
    server_id: String,
    options: ServerBackupOptions,
    local_path: String,
    archive_password: Option<String>,
    password: Option<String>,
    on_event: Channel<BackupEvent>,
) -> Result<(), String> {
    let (srv, fp) = load_server_and_fp(&state, &server_id)?;
    let key_id = srv.host_key_id();
    let new_fp = server_backup::create_backup(
        srv,
        fp,
        password,
        options,
        local_path,
        archive_password,
        on_event,
    )
    .await?;
    save_tofu_fp(&state, key_id, new_fp);
    Ok(())
}

#[tauri::command]
async fn server_backup_restore(
    state: State<'_, AppState>,
    server_id: String,
    local_path: String,
    archive_password: Option<String>,
    restore_databases: bool,
    install_packages: bool,
    password: Option<String>,
    on_event: Channel<BackupEvent>,
) -> Result<(), String> {
    let (srv, fp) = load_server_and_fp(&state, &server_id)?;
    let key_id = srv.host_key_id();
    let new_fp = server_backup::restore_backup(
        srv,
        fp,
        password,
        local_path,
        archive_password,
        restore_databases,
        install_packages,
        on_event,
    )
    .await?;
    save_tofu_fp(&state, key_id, new_fp);
    Ok(())
}

/* ---------------- Entry ---------------- */

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .expect("не удалось получить папку данных приложения");
            std::fs::create_dir_all(&data_dir)?;
            app.manage(AppState {
                vault: Mutex::new(Vault::new(data_dir)),
                ssh: Arc::new(SshManager::default()),
                sftp: Arc::new(SftpManager::default()),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            vault_status,
            vault_create,
            vault_unlock,
            vault_lock,
            vault_change_password,
            servers_list,
            server_get,
            server_save,
            server_delete,
            server_duplicate,
            known_host_forget,
            history_list,
            history_add,
            history_remove,
            read_text_file,
            backup_export,
            backup_import,
            ssh_connect,
            ssh_write,
            ssh_resize,
            ssh_disconnect,
            sftp_connect,
            sftp_disconnect,
            sftp_list,
            sftp_mkdir,
            sftp_rename,
            sftp_delete,
            sftp_download,
            sftp_upload,
            local_home,
            local_drives,
            local_parent,
            local_list,
            local_mkdir,
            local_rename,
            local_delete,
            server_backup_inspect,
            server_backup_list_dir,
            server_backup_is_encrypted,
            server_backup_create,
            server_backup_restore,
        ])
        .run(tauri::generate_context!())
        .expect("ошибка запуска Vapernal");
}
