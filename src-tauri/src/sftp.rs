//! SFTP-сессии и файловые операции на базе russh-sftp.

use crate::model::Server;
use crate::ssh::{open_authenticated_handle, ClientHandler};
use russh::{client, Disconnect};
use russh_sftp::client::SftpSession;
use russh_sftp::protocol::OpenFlags;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::Arc;
use tauri::ipc::Channel;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::Mutex;

#[derive(Clone, Serialize)]
pub struct SftpEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub is_symlink: bool,
    pub size: u64,
    pub modified: Option<u64>,
    pub permissions: String,
}

#[derive(Clone, Serialize)]
pub struct TransferProgress {
    pub transferred: u64,
    pub total: u64,
}

struct ActiveSftp {
    sftp: Arc<SftpSession>,
    handle: client::Handle<ClientHandler>,
}

#[derive(Default)]
pub struct SftpManager {
    sessions: Mutex<HashMap<String, ActiveSftp>>,
}

fn format_mode(mode: u32) -> String {
    let mut s = String::with_capacity(9);
    let chars = [
        (0o400, 'r'),
        (0o200, 'w'),
        (0o100, 'x'),
        (0o040, 'r'),
        (0o020, 'w'),
        (0o010, 'x'),
        (0o004, 'r'),
        (0o002, 'w'),
        (0o001, 'x'),
    ];
    for (bit, ch) in chars {
        s.push(if mode & bit != 0 { ch } else { '-' });
    }
    s
}

fn join_remote(dir: &str, name: &str) -> String {
    if dir == "/" {
        format!("/{name}")
    } else {
        format!("{}/{}", dir.trim_end_matches('/'), name)
    }
}

impl SftpManager {
    pub async fn connect(
        &self,
        session_id: String,
        server: Server,
        expected_fp: Option<String>,
        password_override: Option<String>,
    ) -> Result<(String, Option<String>), String> {
        let (handle, new_fp) =
            open_authenticated_handle(&server, expected_fp, password_override).await?;

        let channel = handle
            .channel_open_session()
            .await
            .map_err(|e| format!("Не удалось открыть SFTP-канал: {e}"))?;

        channel
            .request_subsystem(true, "sftp")
            .await
            .map_err(|e| format!("Не удалось запустить подсистему SFTP: {e}"))?;

        let sftp = SftpSession::new(channel.into_stream())
            .await
            .map_err(|e| format!("Ошибка инициализации SFTP: {e}"))?;

        let initial_path = sftp
            .canonicalize(".")
            .await
            .unwrap_or_else(|_| "/".to_string());

        let mut map = self.sessions.lock().await;
        map.insert(
            session_id,
            ActiveSftp {
                sftp: Arc::new(sftp),
                handle,
            },
        );

        Ok((initial_path, new_fp))
    }

    pub async fn get(&self, session_id: &str) -> Result<Arc<SftpSession>, String> {
        let map = self.sessions.lock().await;
        map.get(session_id)
            .map(|a| a.sftp.clone())
            .ok_or_else(|| "SFTP-сессия не найдена".to_string())
    }

    pub async fn disconnect(&self, session_id: &str) {
        let removed = self.sessions.lock().await.remove(session_id);
        if let Some(active) = removed {
            let _ = active.sftp.close().await;
            let _ = active.handle.disconnect(Disconnect::ByApplication, "", "en").await;
        }
    }

    pub async fn disconnect_all(&self) {
        let items: Vec<ActiveSftp> = {
            let mut map = self.sessions.lock().await;
            map.drain().map(|(_, v)| v).collect()
        };
        for active in items {
            let _ = active.sftp.close().await;
            let _ = active.handle.disconnect(Disconnect::ByApplication, "", "en").await;
        }
    }

    pub async fn list_dir(&self, session_id: &str, path: &str) -> Result<(String, Vec<SftpEntry>), String> {
        let sftp = self.get(session_id).await?;
        let canon = sftp
            .canonicalize(path)
            .await
            .map_err(|e| format!("Не удалось открыть папку: {e}"))?;

        let dir = sftp
            .read_dir(&canon)
            .await
            .map_err(|e| format!("Не удалось прочитать список файлов: {e}"))?;

        let mut entries = Vec::new();
        for entry in dir {
            let name = entry.file_name();
            if name == "." || name == ".." {
                continue;
            }
            let full = join_remote(&canon, &name);
            let meta = entry.metadata();
            let is_symlink = meta.is_symlink();
            // Для символических ссылок проверяем, ведёт ли она на папку
            let is_dir = if is_symlink {
                sftp.metadata(&full).await.map(|m| m.is_dir()).unwrap_or(false)
            } else {
                meta.is_dir()
            };
            let size = meta.size.unwrap_or(0);
            let modified = meta.mtime.map(|m| m as u64);
            let permissions = meta
                .permissions
                .map(format_mode)
                .unwrap_or_else(|| "---------".to_string());

            entries.push(SftpEntry {
                name,
                path: full,
                is_dir,
                is_symlink,
                size,
                modified,
                permissions,
            });
        }

        entries.sort_by(|a, b| {
            b.is_dir
                .cmp(&a.is_dir)
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });

        Ok((canon, entries))
    }

    pub async fn mkdir(&self, session_id: &str, path: &str) -> Result<(), String> {
        let sftp = self.get(session_id).await?;
        sftp.create_dir(path)
            .await
            .map_err(|e| format!("Не удалось создать папку: {e}"))
    }

    pub async fn rename(&self, session_id: &str, old_path: &str, new_path: &str) -> Result<(), String> {
        let sftp = self.get(session_id).await?;
        sftp.rename(old_path, new_path)
            .await
            .map_err(|e| format!("Не удалось переименовать: {e}"))
    }

    pub async fn delete(&self, session_id: &str, path: &str, is_dir: bool) -> Result<(), String> {
        let sftp = self.get(session_id).await?;
        if is_dir {
            sftp.remove_dir(path)
                .await
                .map_err(|e| format!("Не удалось удалить папку (возможно, она не пуста): {e}"))
        } else {
            sftp.remove_file(path)
                .await
                .map_err(|e| format!("Не удалось удалить файл: {e}"))
        }
    }

    pub async fn download(
        &self,
        session_id: &str,
        remote_path: &str,
        local_path: &str,
        on_progress: Channel<TransferProgress>,
    ) -> Result<(), String> {
        let sftp = self.get(session_id).await?;
        let total = sftp
            .metadata(remote_path)
            .await
            .ok()
            .and_then(|m| m.size)
            .unwrap_or(0);

        let mut remote = sftp
            .open_with_flags(remote_path, OpenFlags::READ)
            .await
            .map_err(|e| format!("Не удалось открыть удалённый файл: {e}"))?;

        let mut local = tokio::fs::File::create(local_path)
            .await
            .map_err(|e| format!("Не удалось создать локальный файл: {e}"))?;

        let mut buf = vec![0u8; 64 * 1024];
        let mut transferred: u64 = 0;
        let _ = on_progress.send(TransferProgress { transferred: 0, total });

        loop {
            let n = remote
                .read(&mut buf)
                .await
                .map_err(|e| format!("Ошибка чтения файла: {e}"))?;
            if n == 0 {
                break;
            }
            local
                .write_all(&buf[..n])
                .await
                .map_err(|e| format!("Ошибка записи файла: {e}"))?;
            transferred += n as u64;
            let _ = on_progress.send(TransferProgress { transferred, total });
        }

        local
            .flush()
            .await
            .map_err(|e| format!("Ошибка сохранения файла: {e}"))?;
        let _ = remote.shutdown().await;
        Ok(())
    }

    pub async fn upload(
        &self,
        session_id: &str,
        local_path: &str,
        remote_path: &str,
        on_progress: Channel<TransferProgress>,
    ) -> Result<(), String> {
        let sftp = self.get(session_id).await?;
        let mut local = tokio::fs::File::open(local_path)
            .await
            .map_err(|e| format!("Не удалось открыть локальный файл: {e}"))?;

        let total = local.metadata().await.map(|m| m.len()).unwrap_or(0);

        let mut remote = sftp
            .open_with_flags(
                remote_path,
                OpenFlags::CREATE | OpenFlags::TRUNCATE | OpenFlags::WRITE,
            )
            .await
            .map_err(|e| format!("Не удалось создать удалённый файл: {e}"))?;

        let mut buf = vec![0u8; 64 * 1024];
        let mut transferred: u64 = 0;
        let _ = on_progress.send(TransferProgress { transferred: 0, total });

        loop {
            let n = local
                .read(&mut buf)
                .await
                .map_err(|e| format!("Ошибка чтения локального файла: {e}"))?;
            if n == 0 {
                break;
            }
            remote
                .write_all(&buf[..n])
                .await
                .map_err(|e| format!("Ошибка загрузки файла: {e}"))?;
            transferred += n as u64;
            let _ = on_progress.send(TransferProgress { transferred, total });
        }

        remote
            .flush()
            .await
            .map_err(|e| format!("Ошибка завершения загрузки: {e}"))?;
        let _ = remote.shutdown().await;
        Ok(())
    }
}
