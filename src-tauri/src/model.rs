use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum AuthType {
    #[default]
    Password,
    Key,
}

/// Полная запись сервера (с секретами). Хранится только в зашифрованном хранилище.
#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct Server {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
    pub host: String,
    #[serde(default = "default_port")]
    pub port: u16,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub auth_type: AuthType,
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default)]
    pub private_key: Option<String>,
    #[serde(default)]
    pub passphrase: Option<String>,
    #[serde(default)]
    pub provider: String,
    #[serde(default)]
    pub country: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub notes: String,
    /// Дата окончания аренды сервера в формате YYYY-MM-DD
    #[serde(default)]
    pub expires_at: Option<String>,
    #[serde(default)]
    pub created_at: i64,
    #[serde(default)]
    pub updated_at: i64,
    #[serde(default)]
    pub last_connected: Option<i64>,
}

fn default_port() -> u16 {
    22
}

impl Server {
    pub fn host_key_id(&self) -> String {
        format!("{}:{}", self.host.to_lowercase(), self.port)
    }

    /// Пустые строки секретов превращаем в None
    pub fn normalize(&mut self) {
        fn norm(v: &mut Option<String>) {
            if v.as_deref().map(|s| s.is_empty()).unwrap_or(false) {
                *v = None;
            }
        }
        norm(&mut self.password);
        norm(&mut self.private_key);
        norm(&mut self.passphrase);
        if let Some(d) = &mut self.expires_at {
            let t = d.trim().to_string();
            if t.is_empty() {
                self.expires_at = None;
            } else {
                *d = t;
            }
        }
        self.host = self.host.trim().to_string();
        self.name = self.name.trim().to_string();
        self.username = self.username.trim().to_string();
        self.provider = self.provider.trim().to_string();
        self.country = self.country.trim().to_uppercase();
        self.tags = self
            .tags
            .iter()
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
            .collect();
    }

    pub fn strip_secrets(&mut self) {
        self.password = None;
        self.private_key = None;
        self.passphrase = None;
    }

    pub fn has_secrets(&self) -> bool {
        self.password.is_some() || self.private_key.is_some()
    }
}

/// То, что уходит в список на фронтенд — без паролей и ключей.
#[derive(Clone, Debug, Serialize)]
pub struct ServerSummary {
    pub id: String,
    pub name: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth_type: AuthType,
    pub provider: String,
    pub country: String,
    pub tags: Vec<String>,
    pub notes: String,
    pub expires_at: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    pub last_connected: Option<i64>,
}

impl From<&Server> for ServerSummary {
    fn from(s: &Server) -> Self {
        Self {
            id: s.id.clone(),
            name: s.name.clone(),
            host: s.host.clone(),
            port: s.port,
            username: s.username.clone(),
            auth_type: s.auth_type,
            provider: s.provider.clone(),
            country: s.country.clone(),
            tags: s.tags.clone(),
            notes: s.notes.clone(),
            expires_at: s.expires_at.clone(),
            created_at: s.created_at,
            updated_at: s.updated_at,
            last_connected: s.last_connected,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct VaultData {
    #[serde(default)]
    pub servers: Vec<Server>,
    /// "host:port" -> отпечаток SHA256 ключа сервера (TOFU)
    #[serde(default)]
    pub known_hosts: HashMap<String, String>,
    /// История введённых команд (от новых к старым)
    #[serde(default)]
    pub command_history: Vec<String>,
}

pub fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}
