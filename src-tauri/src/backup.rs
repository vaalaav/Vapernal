//! Резервное копирование серверов в зашифрованный файл .vpbak

use crate::crypto::{self, Envelope, KdfParams};
use crate::model::{now, Server, VaultData};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;

const FORMAT: &str = "vapernal-backup";

#[derive(Serialize, Deserialize)]
struct BackupPayload {
    app: String,
    exported_at: i64,
    servers: Vec<Server>,
    #[serde(default)]
    known_hosts: HashMap<String, String>,
}

#[derive(Serialize, Default)]
pub struct ImportReport {
    pub added: usize,
    pub updated: usize,
    pub skipped: usize,
    pub total: usize,
}

pub fn export(
    data: &VaultData,
    path: &Path,
    password: &str,
    include_secrets: bool,
) -> Result<usize, String> {
    if password.chars().count() < 6 {
        return Err("Пароль файла должен быть не короче 6 символов".into());
    }
    let mut servers = data.servers.clone();
    if !include_secrets {
        servers.iter_mut().for_each(|s| s.strip_secrets());
    }
    let count = servers.len();
    let payload = BackupPayload {
        app: "Vapernal".into(),
        exported_at: now(),
        servers,
        known_hosts: data.known_hosts.clone(),
    };
    let json = zeroize::Zeroizing::new(serde_json::to_vec(&payload).map_err(|e| e.to_string())?);
    let kdf = KdfParams::default();
    let salt = crypto::random_bytes(16);
    let key = crypto::derive_key(password, &salt, &kdf)?;
    let mut env = crypto::seal(&key, &salt, &kdf, FORMAT, &json)?;
    env.created_at = Some(payload.exported_at);
    env.includes_secrets = Some(include_secrets);
    let out = serde_json::to_vec_pretty(&env).map_err(|e| e.to_string())?;
    std::fs::write(path, out).map_err(|e| format!("Не удалось записать файл: {e}"))?;
    Ok(count)
}

pub fn import(
    data: &mut VaultData,
    path: &Path,
    password: &str,
    mode: &str,
) -> Result<ImportReport, String> {
    let raw = std::fs::read_to_string(path).map_err(|e| format!("Не удалось прочитать файл: {e}"))?;
    let env: Envelope = serde_json::from_str(&raw)
        .map_err(|_| "Это не файл резервной копии Vapernal".to_string())?;
    if env.format != FORMAT {
        return Err("Это не файл резервной копии Vapernal".into());
    }
    let salt = crypto::salt_of(&env)?;
    let key = crypto::derive_key(password, &salt, &env.kdf)?;
    let pt = crypto::open(&key, &env)?.ok_or("Неверный пароль файла")?;
    let payload: BackupPayload =
        serde_json::from_slice(&pt).map_err(|_| "Содержимое резервной копии повреждено".to_string())?;

    let mut report = ImportReport {
        total: payload.servers.len(),
        ..Default::default()
    };

    let mut incoming = payload.servers;
    for s in incoming.iter_mut() {
        s.normalize();
        if s.id.is_empty() {
            s.id = uuid::Uuid::new_v4().to_string();
        }
    }

    if mode == "replace" {
        report.added = incoming.len();
        data.servers = incoming;
        data.known_hosts = payload.known_hosts;
        return Ok(report);
    }

    // merge
    for inc in incoming {
        if let Some(existing) = data.servers.iter_mut().find(|e| e.id == inc.id) {
            if inc.updated_at >= existing.updated_at {
                let keep_secrets = !inc.has_secrets() && existing.has_secrets();
                let (pw, key, pass) = (
                    existing.password.clone(),
                    existing.private_key.clone(),
                    existing.passphrase.clone(),
                );
                let last = existing.last_connected.max(inc.last_connected);
                *existing = inc;
                existing.last_connected = last;
                if keep_secrets {
                    existing.password = pw;
                    existing.private_key = key;
                    existing.passphrase = pass;
                }
                report.updated += 1;
            } else {
                report.skipped += 1;
            }
        } else if data.servers.iter().any(|e| {
            e.host.eq_ignore_ascii_case(&inc.host)
                && e.port == inc.port
                && e.username == inc.username
                && e.name == inc.name
        }) {
            // точно такой же сервер уже есть (другой id) — пропускаем дубликат
            report.skipped += 1;
        } else {
            data.servers.push(inc);
            report.added += 1;
        }
    }
    for (k, v) in payload.known_hosts {
        data.known_hosts.entry(k).or_insert(v);
    }
    Ok(report)
}
