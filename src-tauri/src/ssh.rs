//! SSH-сессии на базе russh 0.66.

use crate::model::{AuthType, Server};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use russh::client::{self, KeyboardInteractiveAuthResponse};
use russh::keys::{decode_secret_key, HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate};
use russh::{ChannelMsg, Disconnect};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::ipc::Channel;
use tokio::sync::mpsc;

#[derive(Clone, Serialize)]
#[serde(tag = "event", rename_all = "lowercase")]
pub enum SshEvent {
    Data { data: String },
    Closed { reason: Option<String> },
}

enum SessionCmd {
    Write(Vec<u8>),
    Resize(u32, u32),
    Disconnect,
}

#[derive(Default)]
pub struct SshManager {
    sessions: Mutex<HashMap<String, mpsc::Sender<SessionCmd>>>,
}

impl SshManager {
    fn insert(&self, id: String, tx: mpsc::Sender<SessionCmd>) {
        if let Ok(mut map) = self.sessions.lock() {
            map.insert(id, tx);
        }
    }

    pub fn remove(&self, id: &str) {
        if let Ok(mut map) = self.sessions.lock() {
            map.remove(id);
        }
    }

    pub fn send_write(&self, id: &str, data: Vec<u8>) -> Result<(), String> {
        let tx = self
            .sessions
            .lock()
            .map_err(|_| "Внутренняя ошибка".to_string())?
            .get(id)
            .cloned()
            .ok_or_else(|| "Сессия не найдена".to_string())?;
        tx.try_send(SessionCmd::Write(data))
            .map_err(|_| "Не удалось отправить данные".to_string())
    }

    pub fn send_resize(&self, id: &str, cols: u32, rows: u32) -> Result<(), String> {
        let tx = self
            .sessions
            .lock()
            .map_err(|_| "Внутренняя ошибка".to_string())?
            .get(id)
            .cloned()
            .ok_or_else(|| "Сессия не найдена".to_string())?;
        tx.try_send(SessionCmd::Resize(cols, rows))
            .map_err(|_| "Не удалось изменить размер".to_string())
    }

    pub fn disconnect(&self, id: &str) {
        if let Ok(mut map) = self.sessions.lock() {
            if let Some(tx) = map.remove(id) {
                let _ = tx.try_send(SessionCmd::Disconnect);
            }
        }
    }

    pub fn disconnect_all(&self) {
        if let Ok(mut map) = self.sessions.lock() {
            for (_, tx) in map.drain() {
                let _ = tx.try_send(SessionCmd::Disconnect);
            }
        }
    }
}

pub(crate) struct ClientHandler {
    expected_fp: Option<String>,
    observed_fp: Arc<Mutex<Option<String>>>,
    key_mismatch: Arc<Mutex<Option<(String, String)>>>,
}

impl client::Handler for ClientHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let fp = server_public_key
            .public_key()
            .fingerprint(HashAlg::Sha256)
            .to_string();
        if let Ok(mut o) = self.observed_fp.lock() {
            *o = Some(fp.clone());
        }
        if let Some(expected) = &self.expected_fp {
            if expected != &fp {
                if let Ok(mut m) = self.key_mismatch.lock() {
                    *m = Some((expected.clone(), fp));
                }
                return Ok(false);
            }
        }
        Ok(true)
    }
}

/// Устанавливает SSH-соединение, проверяет отпечаток (TOFU) и выполняет аутентификацию.
/// Возвращает (Handle, новый_отпечаток_если_TOFU).
pub(crate) async fn open_authenticated_handle(
    server: &Server,
    expected_fp: Option<String>,
    password_override: Option<String>,
) -> Result<(client::Handle<ClientHandler>, Option<String>), String> {
    // Заранее проверяем наличие учётных данных, чтобы не открывать соединение зря
    let effective_password = password_override
        .filter(|p| !p.is_empty())
        .or_else(|| server.password.clone());

    if server.auth_type == AuthType::Password && effective_password.is_none() {
        return Err("NEED_PASSWORD".into());
    }
    if server.auth_type == AuthType::Key && server.private_key.as_deref().unwrap_or("").trim().is_empty() {
        return Err("Не задан приватный SSH-ключ".into());
    }

    let config = Arc::new(client::Config {
        keepalive_interval: Some(Duration::from_secs(30)),
        keepalive_max: 3,
        nodelay: true,
        ..Default::default()
    });

    let observed_fp = Arc::new(Mutex::new(None));
    let key_mismatch = Arc::new(Mutex::new(None));

    let handler = ClientHandler {
        expected_fp: expected_fp.clone(),
        observed_fp: observed_fp.clone(),
        key_mismatch: key_mismatch.clone(),
    };

    let addr = (server.host.as_str(), server.port);
    let connect_fut = client::connect(config, addr, handler);
    let mut handle = match tokio::time::timeout(Duration::from_secs(20), connect_fut).await {
        Ok(Ok(h)) => h,
        Ok(Err(e)) => {
            if let Ok(m) = key_mismatch.lock() {
                if let Some((old, new)) = m.as_ref() {
                    return Err(format!(
                        "Ключ сервера изменился!\nОжидался: {old}\nПолучен: {new}\nЕсли сервер переустанавливался, нажмите «Сбросить ключ сервера» в его настройках."
                    ));
                }
            }
            return Err(format!("Ошибка подключения: {e}"));
        }
        Err(_) => return Err("Таймаут подключения (20 сек)".into()),
    };

    let new_fp = if expected_fp.is_none() {
        observed_fp.lock().ok().and_then(|g| g.clone())
    } else {
        None
    };

    // Аутентификация
    let authed = match server.auth_type {
        AuthType::Password => {
            let pw = effective_password.unwrap_or_default();
            let res = handle
                .authenticate_password(&server.username, &pw)
                .await
                .map_err(|e| format!("Ошибка аутентификации: {e}"))?;
            if res.success() {
                true
            } else {
                // Некоторые серверы требуют keyboard-interactive вместо обычного password
                match handle
                    .authenticate_keyboard_interactive_start(&server.username, None)
                    .await
                {
                    Ok(KeyboardInteractiveAuthResponse::Success) => true,
                    Ok(KeyboardInteractiveAuthResponse::InfoRequest { prompts, .. }) => {
                        let answers = vec![pw.clone(); prompts.len()];
                        matches!(
                            handle.authenticate_keyboard_interactive_respond(answers).await,
                            Ok(KeyboardInteractiveAuthResponse::Success)
                        )
                    }
                    _ => false,
                }
            }
        }
        AuthType::Key => {
            let key_text = server.private_key.as_deref().unwrap_or("");
            let passphrase = server.passphrase.as_deref().filter(|s| !s.is_empty());
            let key = decode_secret_key(key_text, passphrase)
                .map_err(|e| format!("Не удалось прочитать SSH-ключ: {e}"))?;
            let rsa_hash = handle.best_supported_rsa_hash().await.ok().flatten().flatten();
            let res = handle
                .authenticate_publickey(
                    &server.username,
                    PrivateKeyWithHashAlg::new(Arc::new(key), rsa_hash),
                )
                .await
                .map_err(|e| format!("Ошибка аутентификации по ключу: {e}"))?;
            res.success()
        }
    };

    if !authed {
        let _ = handle.disconnect(Disconnect::ByApplication, "", "en").await;
        return Err("AUTH_FAILED".into());
    }

    Ok((handle, new_fp))
}

/// Подключается к SSH-серверу, проверяет отпечаток ключа (TOFU), выполняет аутентификацию,
/// открывает PTY + shell и запускает фоновую задачу для обмена данными.
/// Возвращает новый отпечаток ключа, если сервер был встречен впервые.
pub async fn connect_session(
    ssh_mgr: Arc<SshManager>,
    session_id: String,
    server: Server,
    expected_fp: Option<String>,
    password_override: Option<String>,
    cols: u32,
    rows: u32,
    on_event: Channel<SshEvent>,
) -> Result<Option<String>, String> {
    let cols = cols.max(10);
    let rows = rows.max(4);

    let (handle, new_fp) = open_authenticated_handle(&server, expected_fp, password_override).await?;

    // Открываем канал, PTY и shell
    let channel = handle
        .channel_open_session()
        .await
        .map_err(|e| format!("Не удалось открыть сессию: {e}"))?;

    channel
        .request_pty(false, "xterm-256color", cols, rows, 0, 0, &[])
        .await
        .map_err(|e| format!("Не удалось запросить PTY: {e}"))?;

    channel
        .request_shell(false)
        .await
        .map_err(|e| format!("Не удалось запустить оболочку: {e}"))?;

    let (cmd_tx, mut cmd_rx) = mpsc::channel::<SessionCmd>(256);
    ssh_mgr.insert(session_id.clone(), cmd_tx);

    let (mut read_half, write_half) = channel.split();

    tokio::spawn(async move {
        let mut reason: Option<String> = None;

        loop {
            tokio::select! {
                msg = read_half.wait() => {
                    match msg {
                        Some(ChannelMsg::Data { data }) => {
                            let _ = on_event.send(SshEvent::Data { data: B64.encode(&data) });
                        }
                        Some(ChannelMsg::ExtendedData { data, .. }) => {
                            let _ = on_event.send(SshEvent::Data { data: B64.encode(&data) });
                        }
                        Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => {
                            break;
                        }
                        Some(ChannelMsg::ExitStatus { exit_status }) => {
                            if exit_status != 0 {
                                reason = Some(format!("код выхода {exit_status}"));
                            }
                        }
                        _ => {}
                    }
                }
                cmd = cmd_rx.recv() => {
                    match cmd {
                        Some(SessionCmd::Write(bytes)) => {
                            if write_half.data(&bytes[..]).await.is_err() {
                                reason = Some("ошибка записи".into());
                                break;
                            }
                        }
                        Some(SessionCmd::Resize(c, r)) => {
                            let _ = write_half.window_change(c.max(10), r.max(4), 0, 0).await;
                        }
                        Some(SessionCmd::Disconnect) | None => {
                            let _ = write_half.eof().await;
                            let _ = write_half.close().await;
                            break;
                        }
                    }
                }
            }
        }

        ssh_mgr.remove(&session_id);
        let _ = handle.disconnect(Disconnect::ByApplication, "", "en").await;
        let _ = on_event.send(SshEvent::Closed { reason });
    });

    Ok(new_fp)
}
