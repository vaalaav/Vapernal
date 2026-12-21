//! Зашифрованное хранилище серверов, защищённое мастер-паролем.

use crate::crypto::{self, Envelope, KdfParams, Key};
use crate::model::VaultData;
use std::path::PathBuf;

const FORMAT: &str = "vapernal-vault";

struct Unlocked {
    key: Key,
    salt: Vec<u8>,
    kdf: KdfParams,
    data: VaultData,
}

pub struct Vault {
    path: PathBuf,
    unlocked: Option<Unlocked>,
}

impl Vault {
    pub fn new(dir: PathBuf) -> Self {
        Self {
            path: dir.join("vault.vpv"),
            unlocked: None,
        }
    }

    pub fn status(&self) -> &'static str {
        if self.unlocked.is_some() {
            "unlocked"
        } else if self.path.exists() {
            "locked"
        } else {
            "new"
        }
    }

    pub fn create(&mut self, password: &str) -> Result<(), String> {
        if self.path.exists() {
            return Err("Хранилище уже существует".into());
        }
        if password.chars().count() < 6 {
            return Err("Мастер-пароль должен быть не короче 6 символов".into());
        }
        let kdf = KdfParams::default();
        let salt = crypto::random_bytes(16);
        let key = crypto::derive_key(password, &salt, &kdf)?;
        self.unlocked = Some(Unlocked {
            key,
            salt,
            kdf,
            data: VaultData::default(),
        });
        self.save()
    }

    pub fn unlock(&mut self, password: &str) -> Result<(), String> {
        let raw = std::fs::read_to_string(&self.path)
            .map_err(|e| format!("Не удалось прочитать хранилище: {e}"))?;
        let env: Envelope =
            serde_json::from_str(&raw).map_err(|_| "Файл хранилища повреждён".to_string())?;
        if env.format != FORMAT {
            return Err("Неизвестный формат хранилища".into());
        }
        let salt = crypto::salt_of(&env)?;
        let key = crypto::derive_key(password, &salt, &env.kdf)?;
        let pt = crypto::open(&key, &env)?.ok_or("Неверный мастер-пароль")?;
        let data: VaultData =
            serde_json::from_slice(&pt).map_err(|_| "Данные хранилища повреждены".to_string())?;
        self.unlocked = Some(Unlocked {
            key,
            salt,
            kdf: env.kdf,
            data,
        });
        Ok(())
    }

    pub fn lock(&mut self) {
        self.unlocked = None;
    }

    pub fn change_password(&mut self, old: &str, new: &str) -> Result<(), String> {
        let u = self.unlocked.as_ref().ok_or("Хранилище заблокировано")?;
        let check = crypto::derive_key(old, &u.salt, &u.kdf)?;
        if check.as_ref() != u.key.as_ref() {
            return Err("Текущий мастер-пароль указан неверно".into());
        }
        if new.chars().count() < 6 {
            return Err("Новый пароль должен быть не короче 6 символов".into());
        }
        let kdf = KdfParams::default();
        let salt = crypto::random_bytes(16);
        let key = crypto::derive_key(new, &salt, &kdf)?;
        let u = self.unlocked.as_mut().unwrap();
        u.key = key;
        u.salt = salt;
        u.kdf = kdf;
        self.save()
    }

    pub fn data(&self) -> Result<&VaultData, String> {
        self.unlocked
            .as_ref()
            .map(|u| &u.data)
            .ok_or_else(|| "Хранилище заблокировано".into())
    }

    pub fn data_mut(&mut self) -> Result<&mut VaultData, String> {
        self.unlocked
            .as_mut()
            .map(|u| &mut u.data)
            .ok_or_else(|| "Хранилище заблокировано".into())
    }

    pub fn save(&self) -> Result<(), String> {
        let u = self.unlocked.as_ref().ok_or("Хранилище заблокировано")?;
        let json = zeroize::Zeroizing::new(serde_json::to_vec(&u.data).map_err(|e| e.to_string())?);
        let env = crypto::seal(&u.key, &u.salt, &u.kdf, FORMAT, &json)?;
        let out = serde_json::to_vec_pretty(&env).map_err(|e| e.to_string())?;
        if let Some(dir) = self.path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        crypto::write_atomic(&self.path, &out)
    }
}
