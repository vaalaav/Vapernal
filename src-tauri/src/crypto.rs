//! Шифрование: Argon2id (вывод ключа из пароля) + AES-256-GCM.

use aes_gcm::aead::rand_core::RngCore;
use aes_gcm::aead::{Aead, AeadCore, KeyInit, OsRng};
use aes_gcm::{Aes256Gcm, Nonce};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use serde::{Deserialize, Serialize};
use std::path::Path;
use zeroize::Zeroizing;

pub type Key = Zeroizing<[u8; 32]>;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct KdfParams {
    pub alg: String,
    pub m_cost: u32,
    pub t_cost: u32,
    pub p_cost: u32,
}

impl Default for KdfParams {
    fn default() -> Self {
        Self {
            alg: "argon2id".into(),
            m_cost: 64 * 1024, // 64 МиБ
            t_cost: 3,
            p_cost: 1,
        }
    }
}

/// Зашифрованный контейнер (используется и для хранилища, и для бэкапа)
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Envelope {
    pub format: String,
    pub version: u32,
    pub kdf: KdfParams,
    pub salt: String,
    pub nonce: String,
    pub ciphertext: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub created_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub includes_secrets: Option<bool>,
}

pub fn random_bytes(n: usize) -> Vec<u8> {
    let mut v = vec![0u8; n];
    OsRng.fill_bytes(&mut v);
    v
}

pub fn derive_key(password: &str, salt: &[u8], p: &KdfParams) -> Result<Key, String> {
    if p.alg != "argon2id" {
        return Err(format!("Неподдерживаемый алгоритм KDF: {}", p.alg));
    }
    let params = Params::new(p.m_cost, p.t_cost, p.p_cost, Some(32)).map_err(|e| e.to_string())?;
    let argon = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut key = Zeroizing::new([0u8; 32]);
    argon
        .hash_password_into(password.as_bytes(), salt, key.as_mut())
        .map_err(|e| e.to_string())?;
    Ok(key)
}

pub fn seal(
    key: &Key,
    salt: &[u8],
    kdf: &KdfParams,
    format: &str,
    plaintext: &[u8],
) -> Result<Envelope, String> {
    let cipher = Aes256Gcm::new_from_slice(key.as_ref()).map_err(|e| e.to_string())?;
    let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
    let ct = cipher
        .encrypt(&nonce, plaintext)
        .map_err(|_| "Ошибка шифрования".to_string())?;
    Ok(Envelope {
        format: format.into(),
        version: 1,
        kdf: kdf.clone(),
        salt: B64.encode(salt),
        nonce: B64.encode(nonce),
        ciphertext: B64.encode(ct),
        created_at: None,
        includes_secrets: None,
    })
}

/// Возвращает None, если ключ неверный (ошибка аутентификации GCM)
pub fn open(key: &Key, env: &Envelope) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
    let cipher = Aes256Gcm::new_from_slice(key.as_ref()).map_err(|e| e.to_string())?;
    let nonce = B64.decode(&env.nonce).map_err(|_| "Повреждённый файл (nonce)")?;
    if nonce.len() != 12 {
        return Err("Повреждённый файл (nonce)".into());
    }
    let ct = B64.decode(&env.ciphertext).map_err(|_| "Повреждённый файл (данные)")?;
    match cipher.decrypt(Nonce::from_slice(&nonce), ct.as_ref()) {
        Ok(pt) => Ok(Some(Zeroizing::new(pt))),
        Err(_) => Ok(None),
    }
}

pub fn salt_of(env: &Envelope) -> Result<Vec<u8>, String> {
    B64.decode(&env.salt).map_err(|_| "Повреждённый файл (salt)".to_string())
}

/// Атомарная запись: сначала во временный файл, затем переименование
pub fn write_atomic(path: &Path, data: &[u8]) -> Result<(), String> {
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, data).map_err(|e| format!("Не удалось записать файл: {e}"))?;
    std::fs::rename(&tmp, path).map_err(|e| format!("Не удалось сохранить файл: {e}"))?;
    Ok(())
}
