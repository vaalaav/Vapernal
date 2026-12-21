//! Локальная файловая система для левой панели SFTP.

use crate::sftp::SftpEntry;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

pub fn home_dir() -> String {
    std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_else(|_| "C:\\".to_string())
}

pub fn list_drives() -> Vec<String> {
    let mut drives = Vec::new();
    #[cfg(windows)]
    {
        for letter in b'A'..=b'Z' {
            let p = format!("{}:\\", letter as char);
            if Path::new(&p).exists() {
                drives.push(p);
            }
        }
    }
    #[cfg(not(windows))]
    {
        drives.push("/".to_string());
    }
    drives
}

pub fn parent_path(path: &str) -> String {
    let p = Path::new(path);
    if let Some(parent) = p.parent() {
        let s = parent.to_string_lossy().to_string();
        if !s.is_empty() {
            return s;
        }
    }
    path.to_string()
}

pub fn list_dir(path: &str) -> Result<(String, Vec<SftpEntry>), String> {
    let pb = if path.trim().is_empty() {
        PathBuf::from(home_dir())
    } else {
        PathBuf::from(path)
    };
    let display_path = std::fs::canonicalize(&pb)
        .map(|p| {
            let s = p.to_string_lossy().to_string();
            // Убираем Windows-префикс \\?\ для удобного отображения
            s.strip_prefix("\\\\?\\").unwrap_or(&s).to_string()
        })
        .unwrap_or_else(|_| pb.to_string_lossy().to_string());

    let rd = std::fs::read_dir(&pb)
        .map_err(|e| format!("Не удалось открыть локальную папку: {e}"))?;

    let mut entries = Vec::new();
    for item in rd.flatten() {
        let name = item.file_name().to_string_lossy().to_string();
        let full = item.path().to_string_lossy().to_string();
        let meta = match item.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        let is_dir = meta.is_dir();
        let is_symlink = meta.file_type().is_symlink();
        let size = if is_dir { 0 } else { meta.len() };
        let modified = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs());
        let permissions = if meta.permissions().readonly() {
            "r--".to_string()
        } else {
            "rw-".to_string()
        };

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

    Ok((display_path, entries))
}

pub fn mkdir(path: &str) -> Result<(), String> {
    std::fs::create_dir_all(path)
        .map_err(|e| format!("Не удалось создать папку: {e}"))
}

pub fn rename(old_path: &str, new_path: &str) -> Result<(), String> {
    std::fs::rename(old_path, new_path)
        .map_err(|e| format!("Не удалось переименовать: {e}"))
}

pub fn delete(path: &str, is_dir: bool) -> Result<(), String> {
    if is_dir {
        std::fs::remove_dir(path)
            .map_err(|e| format!("Не удалось удалить папку (возможно, она не пуста): {e}"))
    } else {
        std::fs::remove_file(path)
            .map_err(|e| format!("Не удалось удалить файл: {e}"))
    }
}
