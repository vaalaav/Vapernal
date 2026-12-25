//! Бэкап и восстановление рабочего окружения Linux-сервера по SSH + SFTP.

use crate::crypto::{self, KdfParams};
use crate::model::Server;
use crate::ssh::{open_authenticated_handle, ClientHandler};
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use russh::{client, ChannelMsg, Disconnect};
use russh_sftp::client::SftpSession;
use russh_sftp::protocol::OpenFlags;
use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri::ipc::Channel;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const ENC_MAGIC: &[u8] = b"VPBKE1\n";
const ENC_CHUNK: usize = 1024 * 1024; // 1 МиБ

pub fn is_encrypted_file(path: &str) -> Result<bool, String> {
    let mut f = std::fs::File::open(path).map_err(|e| format!("Не удалось открыть файл: {e}"))?;
    let mut head = [0u8; 7];
    let n = std::io::Read::read(&mut f, &mut head).map_err(|e| format!("Ошибка чтения: {e}"))?;
    Ok(n == ENC_MAGIC.len() && &head == ENC_MAGIC)
}

fn chunk_nonce(base: &[u8; 12], idx: u64) -> [u8; 12] {
    let mut n = *base;
    let b = idx.to_le_bytes();
    for i in 0..8 {
        n[4 + i] ^= b[i];
    }
    n
}

fn encrypt_file(src: &Path, dst: &Path, password: &str) -> Result<(), String> {
    use std::io::{Read, Write};
    if password.chars().count() < 6 {
        return Err("Пароль архива должен быть не короче 6 символов".into());
    }
    let kdf = KdfParams::default();
    let salt = crypto::random_bytes(16);
    let base_vec = crypto::random_bytes(12);
    let mut base_nonce = [0u8; 12];
    base_nonce.copy_from_slice(&base_vec);
    let key = crypto::derive_key(password, &salt, &kdf)?;
    let cipher = Aes256Gcm::new_from_slice(key.as_ref()).map_err(|e| e.to_string())?;

    let mut fin = std::fs::File::open(src).map_err(|e| format!("Не удалось открыть архив: {e}"))?;
    let mut fout = std::fs::File::create(dst).map_err(|e| format!("Не удалось создать зашифрованный файл: {e}"))?;

    fout.write_all(ENC_MAGIC).map_err(|e| e.to_string())?;
    fout.write_all(&salt).map_err(|e| e.to_string())?;
    fout.write_all(&base_nonce).map_err(|e| e.to_string())?;

    let mut buf = vec![0u8; ENC_CHUNK];
    let mut idx: u64 = 0;
    loop {
        let n = fin.read(&mut buf).map_err(|e| format!("Ошибка чтения архива: {e}"))?;
        if n == 0 {
            break;
        }
        let nb = chunk_nonce(&base_nonce, idx);
        let ct = cipher
            .encrypt(Nonce::from_slice(&nb), &buf[..n])
            .map_err(|_| "Ошибка шифрования блока".to_string())?;
        let len_le = (ct.len() as u32).to_le_bytes();
        fout.write_all(&len_le).map_err(|e| e.to_string())?;
        fout.write_all(&ct).map_err(|e| e.to_string())?;
        idx += 1;
    }
    fout.flush().map_err(|e| e.to_string())?;
    Ok(())
}

fn decrypt_file(src: &Path, dst: &Path, password: &str) -> Result<(), String> {
    use std::io::{Read, Write};
    let mut fin = std::fs::File::open(src).map_err(|e| format!("Не удалось открыть файл бэкапа: {e}"))?;
    let mut magic = [0u8; 7];
    fin.read_exact(&mut magic).map_err(|_| "Повреждённый зашифрованный файл".to_string())?;
    if &magic != ENC_MAGIC {
        return Err("Неизвестный формат зашифрованного бэкапа".into());
    }
    let mut salt = [0u8; 16];
    let mut base_nonce = [0u8; 12];
    fin.read_exact(&mut salt).map_err(|_| "Повреждённый зашифрованный файл".to_string())?;
    fin.read_exact(&mut base_nonce).map_err(|_| "Повреждённый зашифрованный файл".to_string())?;

    let kdf = KdfParams::default();
    let key = crypto::derive_key(password, &salt, &kdf)?;
    let cipher = Aes256Gcm::new_from_slice(key.as_ref()).map_err(|e| e.to_string())?;

    let mut fout = std::fs::File::create(dst).map_err(|e| format!("Не удалось создать временный файл: {e}"))?;
    let mut len_buf = [0u8; 4];
    let mut idx: u64 = 0;

    loop {
        match fin.read_exact(&mut len_buf) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => break,
            Err(e) => return Err(format!("Ошибка чтения файла: {e}")),
        }
        let ct_len = u32::from_le_bytes(len_buf) as usize;
        if ct_len == 0 || ct_len > ENC_CHUNK + 64 {
            let _ = std::fs::remove_file(dst);
            return Err("Повреждённый зашифрованный файл".into());
        }
        let mut ct = vec![0u8; ct_len];
        fin.read_exact(&mut ct).map_err(|_| {
            let _ = std::fs::remove_file(dst);
            "Файл бэкапа оборван".to_string()
        })?;
        let nb = chunk_nonce(&base_nonce, idx);
        let pt = cipher.decrypt(Nonce::from_slice(&nb), ct.as_ref()).map_err(|_| {
            let _ = std::fs::remove_file(dst);
            "Неверный пароль архива бэкапа".to_string()
        })?;
        fout.write_all(&pt).map_err(|e| e.to_string())?;
        idx += 1;
    }
    fout.flush().map_err(|e| e.to_string())?;
    Ok(())
}

#[derive(Clone, Debug, Serialize)]
pub struct BackupEvent {
    pub phase: String,
    pub message: String,
    pub transferred: u64,
    pub total: u64,
}

#[derive(Clone, Debug, Serialize)]
pub struct BackupFsEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
}

#[derive(Clone, Debug, Serialize)]
pub struct ServerInspectInfo {
    pub os_pretty: String,
    pub os_id: String,
    pub arch: String,
    pub is_root: bool,
    pub has_docker: bool,
    pub has_mysql: bool,
    pub has_postgres: bool,
    pub existing_dirs: Vec<String>,
    pub data_bytes: u64,
    pub configs_bytes: u64,
    pub docker_bytes: u64,
    pub full_root_bytes: u64,
}

#[derive(Clone, Debug, Deserialize)]
pub struct ServerBackupOptions {
    pub include_data: bool,
    pub include_configs: bool,
    pub include_packages: bool,
    pub include_docker: bool,
    pub include_databases: bool,
    #[serde(default)]
    pub include_full_root: bool,
    pub custom_paths: Vec<String>,
}

const DEFAULT_DATA_DIRS: &[&str] = &["/var/www", "/opt", "/srv", "/home", "/root"];
const DEFAULT_CONFIG_DIRS: &[&str] = &["/etc"];

const SYSTEM_EXCLUDES: &[&str] = &[
    "/proc",
    "/sys",
    "/dev",
    "/run",
    "/tmp",
    "/mnt",
    "/media",
    "/lost+found",
    "/swapfile",
    "/swap.img",
];

async fn exec_cmd(
    handle: &client::Handle<ClientHandler>,
    cmd: &str,
) -> Result<(u32, String, String), String> {
    let mut channel = handle
        .channel_open_session()
        .await
        .map_err(|e| format!("Не удалось открыть SSH-канал: {e}"))?;
    channel
        .exec(true, cmd)
        .await
        .map_err(|e| format!("Не удалось выполнить команду: {e}"))?;

    let mut stdout = Vec::new();
    let mut stderr = Vec::new();
    let mut exit_code: u32 = 0;

    while let Some(msg) = channel.wait().await {
        match msg {
            ChannelMsg::Data { data } => stdout.extend_from_slice(&data),
            ChannelMsg::ExtendedData { data, .. } => stderr.extend_from_slice(&data),
            ChannelMsg::ExitStatus { exit_status } => exit_code = exit_status,
            ChannelMsg::Eof | ChannelMsg::Close => {}
            _ => {}
        }
    }

    Ok((
        exit_code,
        String::from_utf8_lossy(&stdout).to_string(),
        String::from_utf8_lossy(&stderr).to_string(),
    ))
}

fn sh_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\"'\"'"))
}

fn sanitize_path(p: &str) -> Option<String> {
    let t = p.trim();
    if t.is_empty() || !t.starts_with('/') {
        return None;
    }
    if t == "/" || t.contains('\n') || t.contains('\r') || t.contains('\0') {
        return None;
    }
    Some(t.to_string())
}

async fn open_sftp(handle: &client::Handle<ClientHandler>) -> Result<SftpSession, String> {
    let channel = handle
        .channel_open_session()
        .await
        .map_err(|e| format!("Не удалось открыть SFTP-канал: {e}"))?;
    channel
        .request_subsystem(true, "sftp")
        .await
        .map_err(|e| format!("Не удалось запустить подсистему SFTP: {e}"))?;
    SftpSession::new(channel.into_stream())
        .await
        .map_err(|e| format!("Ошибка инициализации SFTP: {e}"))
}

fn emit(ch: &Channel<BackupEvent>, phase: &str, message: impl Into<String>, transferred: u64, total: u64) {
    let _ = ch.send(BackupEvent {
        phase: phase.to_string(),
        message: message.into(),
        transferred,
        total,
    });
}

pub async fn list_dir(
    server: Server,
    expected_fp: Option<String>,
    password_override: Option<String>,
    path: String,
) -> Result<(Vec<BackupFsEntry>, Option<String>), String> {
    let (handle, new_fp) =
        open_authenticated_handle(&server, expected_fp, password_override).await?;
    let sftp = open_sftp(&handle).await?;
    let target = if path.trim().is_empty() { "/" } else { path.trim() };
    let canon = sftp
        .canonicalize(target)
        .await
        .map_err(|e| format!("Не удалось открыть папку: {e}"))?;

    let dir = sftp
        .read_dir(&canon)
        .await
        .map_err(|e| format!("Не удалось прочитать содержимое: {e}"))?;

    let mut entries = Vec::new();
    for entry in dir {
        let name = entry.file_name();
        if name == "." || name == ".." {
            continue;
        }
        let full = if canon == "/" {
            format!("/{name}")
        } else {
            format!("{}/{}", canon.trim_end_matches('/'), name)
        };
        if SYSTEM_EXCLUDES.iter().any(|ex| *ex == full) {
            continue;
        }
        let meta = entry.metadata();
        let is_dir = if meta.is_symlink() {
            sftp.metadata(&full).await.map(|m| m.is_dir()).unwrap_or(false)
        } else {
            meta.is_dir()
        };
        let size = if is_dir { 0 } else { meta.size.unwrap_or(0) };
        entries.push(BackupFsEntry {
            name,
            path: full,
            is_dir,
            size,
        });
    }

    let _ = sftp.close().await;
    let _ = handle.disconnect(Disconnect::ByApplication, "", "en").await;

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    Ok((entries, new_fp))
}

pub async fn inspect(
    server: Server,
    expected_fp: Option<String>,
    password_override: Option<String>,
) -> Result<(ServerInspectInfo, Option<String>), String> {
    let (handle, new_fp) =
        open_authenticated_handle(&server, expected_fp, password_override).await?;

    let script = r#"
OS_PRETTY=$(. /etc/os-release 2>/dev/null && printf '%s' "$PRETTY_NAME" || uname -sr)
OS_ID=$(. /etc/os-release 2>/dev/null && printf '%s' "$ID" || echo unknown)
ARCH=$(uname -m)
UID_VAL=$(id -u)
HAS_DOCKER=$(command -v docker >/dev/null 2>&1 && echo 1 || echo 0)
HAS_MYSQL=$(command -v mysqldump >/dev/null 2>&1 && echo 1 || echo 0)
HAS_PG=$(command -v pg_dumpall >/dev/null 2>&1 && echo 1 || echo 0)
echo "OS_PRETTY=$OS_PRETTY"
echo "OS_ID=$OS_ID"
echo "ARCH=$ARCH"
echo "UID=$UID_VAL"
echo "DOCKER=$HAS_DOCKER"
echo "MYSQL=$HAS_MYSQL"
echo "PG=$HAS_PG"
EXISTING=""
DATA_BYTES=0
for d in /var/www /opt /srv /home /root; do
  if [ -e "$d" ]; then
    EXISTING="$EXISTING$d,"
    SZ=$(du -sb --exclude='*/node_modules' --exclude='*/.cache' --exclude='*/__pycache__' "$d" 2>/dev/null | awk '{print $1}')
    case "$SZ" in ''|*[!0-9]*) SZ=0 ;; esac
    DATA_BYTES=$((DATA_BYTES + SZ))
  fi
done
CFG_BYTES=$(du -sb /etc 2>/dev/null | awk '{print $1}')
case "$CFG_BYTES" in ''|*[!0-9]*) CFG_BYTES=0 ;; esac
DOCKER_BYTES=0
if [ -d /var/lib/docker/volumes ]; then
  DOCKER_BYTES=$(du -sb /var/lib/docker/volumes 2>/dev/null | awk '{print $1}')
  case "$DOCKER_BYTES" in ''|*[!0-9]*) DOCKER_BYTES=0 ;; esac
fi
FULL_BYTES=$(du -sb \
  --exclude=/proc --exclude=/sys --exclude=/dev --exclude=/run \
  --exclude=/tmp --exclude=/mnt --exclude=/media --exclude=/lost+found \
  --exclude=/swapfile --exclude=/swap.img \
  / 2>/dev/null | awk '{print $1}')
case "$FULL_BYTES" in ''|*[!0-9]*) FULL_BYTES=0 ;; esac
echo "EXISTING=$EXISTING"
echo "DATA_BYTES=$DATA_BYTES"
echo "CFG_BYTES=$CFG_BYTES"
echo "DOCKER_BYTES=$DOCKER_BYTES"
echo "FULL_BYTES=$FULL_BYTES"
"#;

    let (_, out, _) = exec_cmd(&handle, script).await?;
    let _ = handle.disconnect(Disconnect::ByApplication, "", "en").await;

    let mut info = ServerInspectInfo {
        os_pretty: "Linux".into(),
        os_id: "unknown".into(),
        arch: "".into(),
        is_root: false,
        has_docker: false,
        has_mysql: false,
        has_postgres: false,
        existing_dirs: Vec::new(),
        data_bytes: 0,
        configs_bytes: 0,
        docker_bytes: 0,
        full_root_bytes: 0,
    };

    for line in out.lines() {
        if let Some(v) = line.strip_prefix("OS_PRETTY=") {
            if !v.trim().is_empty() {
                info.os_pretty = v.trim().to_string();
            }
        } else if let Some(v) = line.strip_prefix("OS_ID=") {
            info.os_id = v.trim().to_string();
        } else if let Some(v) = line.strip_prefix("ARCH=") {
            info.arch = v.trim().to_string();
        } else if let Some(v) = line.strip_prefix("UID=") {
            info.is_root = v.trim() == "0";
        } else if let Some(v) = line.strip_prefix("DOCKER=") {
            info.has_docker = v.trim() == "1";
        } else if let Some(v) = line.strip_prefix("MYSQL=") {
            info.has_mysql = v.trim() == "1";
        } else if let Some(v) = line.strip_prefix("PG=") {
            info.has_postgres = v.trim() == "1";
        } else if let Some(v) = line.strip_prefix("EXISTING=") {
            info.existing_dirs = v
                .split(',')
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect();
        } else if let Some(v) = line.strip_prefix("DATA_BYTES=") {
            info.data_bytes = v.trim().parse::<u64>().unwrap_or(0);
        } else if let Some(v) = line.strip_prefix("CFG_BYTES=") {
            info.configs_bytes = v.trim().parse::<u64>().unwrap_or(0);
        } else if let Some(v) = line.strip_prefix("DOCKER_BYTES=") {
            info.docker_bytes = v.trim().parse::<u64>().unwrap_or(0);
        } else if let Some(v) = line.strip_prefix("FULL_BYTES=") {
            info.full_root_bytes = v.trim().parse::<u64>().unwrap_or(0);
        }
    }

    Ok((info, new_fp))
}

pub async fn create_backup(
    server: Server,
    expected_fp: Option<String>,
    password_override: Option<String>,
    options: ServerBackupOptions,
    local_path: String,
    archive_password: Option<String>,
    on_event: Channel<BackupEvent>,
) -> Result<Option<String>, String> {
    let want_enc = archive_password.as_deref().map(|s| !s.is_empty()).unwrap_or(false);
    if want_enc && archive_password.as_deref().unwrap_or("").chars().count() < 6 {
        return Err("Пароль архива должен быть не короче 6 символов".into());
    }

    emit(&on_event, "connect", "Подключение к серверу…", 0, 0);
    let (handle, new_fp) =
        open_authenticated_handle(&server, expected_fp, password_override).await?;

    let id = uuid::Uuid::new_v4().to_string();
    let stage = format!("/tmp/vapernal-bkp-{id}");
    let archive = format!("/tmp/vapernal-bkp-{id}.tar.gz");

    let result = async {
        // 1. Создаём временную папку метаданных
        let (code, _, err) = exec_cmd(
            &handle,
            &format!("mkdir -p {stage}/meta {stage}/db {stage}/docker"),
        )
        .await?;
        if code != 0 {
            return Err(format!("Не удалось создать временную папку: {err}"));
        }

        // 2. Паспорт бэкапа (manifest.json)
        emit(&on_event, "prepare", "Сбор информации о системе…", 0, 0);
        let manifest_cmd = format!(
            r#"
OS_PRETTY=$(. /etc/os-release 2>/dev/null && printf '%s' "$PRETTY_NAME" || uname -sr)
OS_ID=$(. /etc/os-release 2>/dev/null && printf '%s' "$ID" || echo unknown)
ARCH=$(uname -m)
HOST=$(hostname 2>/dev/null || echo unknown)
DATE=$(date -u +%Y-%m-%dT%H:%M:%SZ)
cat > {stage}/meta/manifest.json <<EOF
{{
  "app": "Vapernal",
  "format": "server-backup-v1",
  "created_at": "$DATE",
  "hostname": "$HOST",
  "os_pretty": "$OS_PRETTY",
  "os_id": "$OS_ID",
  "arch": "$ARCH",
  "include_data": {},
  "include_configs": {},
  "include_packages": {},
  "include_docker": {},
  "include_databases": {}
}}
EOF
"#,
            options.include_data,
            options.include_configs,
            options.include_packages,
            options.include_docker,
            options.include_databases
        );
        let _ = exec_cmd(&handle, &manifest_cmd).await;

        // 3. Список пакетов
        if options.include_packages {
            emit(&on_event, "packages", "Сохранение списка пакетов…", 0, 0);
            let pkg_cmd = format!(
                r#"
if command -v apt-mark >/dev/null 2>&1; then
  apt-mark showmanual > {stage}/meta/packages-apt.txt 2>/dev/null || true
elif command -v dpkg >/dev/null 2>&1; then
  dpkg --get-selections > {stage}/meta/packages-dpkg.txt 2>/dev/null || true
elif command -v rpm >/dev/null 2>&1; then
  rpm -qa > {stage}/meta/packages-rpm.txt 2>/dev/null || true
elif command -v apk >/dev/null 2>&1; then
  apk info > {stage}/meta/packages-apk.txt 2>/dev/null || true
fi
"#
            );
            let _ = exec_cmd(&handle, &pkg_cmd).await;
        }

        // 4. Cron пользователя
        if options.include_configs {
            emit(&on_event, "configs", "Сохранение расписания cron…", 0, 0);
            let _ = exec_cmd(
                &handle,
                &format!("crontab -l > {stage}/meta/crontab.txt 2>/dev/null || true"),
            )
            .await;
        }

        // 5. Docker
        if options.include_docker {
            emit(&on_event, "docker", "Сохранение информации о Docker…", 0, 0);
            let docker_cmd = format!(
                r#"
if command -v docker >/dev/null 2>&1; then
  docker ps -a --format '{{{{.Names}}}} {{{{.Image}}}} {{{{.Status}}}}' > {stage}/docker/containers.txt 2>/dev/null || true
  docker images --format '{{{{.Repository}}}}:{{{{.Tag}}}}' > {stage}/docker/images.txt 2>/dev/null || true
  docker volume ls -q > {stage}/docker/volumes.txt 2>/dev/null || true
fi
"#
            );
            let _ = exec_cmd(&handle, &docker_cmd).await;
        }

        // 6. Базы данных (автодамп)
        if options.include_databases {
            emit(&on_event, "databases", "Создание дампов баз данных…", 0, 0);
            let db_cmd = format!(
                r#"
if command -v mysqldump >/dev/null 2>&1; then
  mysqldump --all-databases --single-transaction --quick > {stage}/db/mysql-all.sql 2>/dev/null || rm -f {stage}/db/mysql-all.sql
fi
if command -v pg_dumpall >/dev/null 2>&1; then
  su - postgres -c "pg_dumpall" > {stage}/db/postgres-all.sql 2>/dev/null || pg_dumpall > {stage}/db/postgres-all.sql 2>/dev/null || rm -f {stage}/db/postgres-all.sql
fi
"#
            );
            let _ = exec_cmd(&handle, &db_cmd).await;
        }

        // 7. Архивация
        emit(&on_event, "archive", "Упаковка файлов в архив tar.gz…", 0, 0);
        let tar_cmd = if options.include_full_root {
            let excludes = SYSTEM_EXCLUDES
                .iter()
                .map(|p| format!("--exclude='{}'", p.trim_start_matches('/')))
                .collect::<Vec<_>>()
                .join(" ");
            format!(
                r#"
tar -czf {archive} \
  --ignore-failed-read \
  --one-file-system \
  {excludes} \
  -C {stage} meta db docker \
  -C / . 2>/tmp/vapernal-tar-{id}.err
RC=$?
if [ $RC -gt 1 ]; then
  cat /tmp/vapernal-tar-{id}.err >&2
  exit $RC
fi
rm -f /tmp/vapernal-tar-{id}.err
wc -c < {archive}
"#
            )
        } else {
            let mut candidates: Vec<String> = Vec::new();
            if options.include_data {
                for d in DEFAULT_DATA_DIRS {
                    candidates.push((*d).to_string());
                }
            }
            if options.include_configs {
                for d in DEFAULT_CONFIG_DIRS {
                    candidates.push((*d).to_string());
                }
            }
            if options.include_docker {
                candidates.push("/var/lib/docker/volumes".to_string());
            }
            for raw in &options.custom_paths {
                if let Some(p) = sanitize_path(raw) {
                    if !candidates.contains(&p) {
                        candidates.push(p);
                    }
                }
            }
            let mut list_content = String::new();
            for p in &candidates {
                if let Some(rel) = p.strip_prefix('/') {
                    if !rel.is_empty() {
                        list_content.push_str(rel);
                        list_content.push('\n');
                    }
                }
            }
            let quoted_list = sh_quote(&list_content);
            format!(
                r#"
LIST_FILE="{stage}/meta/paths-raw.txt"
FINAL_LIST="{stage}/meta/paths.txt"
printf '%s' {quoted_list} > "$LIST_FILE"
: > "$FINAL_LIST"
while IFS= read -r rel; do
  if [ -n "$rel" ] && [ -e "/$rel" ]; then
    printf '%s\n' "$rel" >> "$FINAL_LIST"
  fi
done < "$LIST_FILE"
if [ -s "$FINAL_LIST" ]; then
  tar -czf {archive} \
    --ignore-failed-read \
    --exclude='*/node_modules' \
    --exclude='*/.cache' \
    --exclude='*/__pycache__' \
    -C {stage} meta db docker \
    -C / -T "$FINAL_LIST" 2>/tmp/vapernal-tar-{id}.err
else
  tar -czf {archive} \
    --ignore-failed-read \
    -C {stage} meta db docker 2>/tmp/vapernal-tar-{id}.err
fi
RC=$?
if [ $RC -gt 1 ]; then
  cat /tmp/vapernal-tar-{id}.err >&2
  exit $RC
fi
rm -f /tmp/vapernal-tar-{id}.err
wc -c < {archive}
"#
            )
        };

        let (code, out, err) = exec_cmd(&handle, &tar_cmd).await?;
        if code != 0 {
            return Err(format!("Ошибка создания архива: {err}"));
        }
        let total = out
            .lines()
            .last()
            .and_then(|s| s.trim().parse::<u64>().ok())
            .unwrap_or(0);

        // 8. Скачиваем архив по SFTP с прогрессом
        let download_target = if want_enc {
            format!("{local_path}.tmp")
        } else {
            local_path.clone()
        };
        emit(&on_event, "download", "Скачивание бэкапа на ПК…", 0, total);
        let sftp = open_sftp(&handle).await?;
        let mut remote = sftp
            .open_with_flags(&archive, OpenFlags::READ)
            .await
            .map_err(|e| format!("Не удалось открыть архив на сервере: {e}"))?;
        let mut local = tokio::fs::File::create(&download_target)
            .await
            .map_err(|e| format!("Не удалось создать локальный файл: {e}"))?;

        let mut buf = vec![0u8; 64 * 1024];
        let mut transferred: u64 = 0;
        loop {
            let n = remote
                .read(&mut buf)
                .await
                .map_err(|e| format!("Ошибка чтения архива: {e}"))?;
            if n == 0 {
                break;
            }
            local
                .write_all(&buf[..n])
                .await
                .map_err(|e| format!("Ошибка записи локального файла: {e}"))?;
            transferred += n as u64;
            emit(&on_event, "download", "Скачивание бэкапа на ПК…", transferred, total);
        }
        local
            .flush()
            .await
            .map_err(|e| format!("Ошибка сохранения файла: {e}"))?;
        drop(local);
        let _ = remote.shutdown().await;
        let _ = sftp.close().await;

        if want_enc {
            emit(&on_event, "encrypt", "Шифрование архива (AES-256-GCM)…", transferred, total);
            let pw = archive_password.unwrap_or_default();
            let src = std::path::PathBuf::from(&download_target);
            let dst = std::path::PathBuf::from(&local_path);
            let enc_res = tokio::task::spawn_blocking(move || encrypt_file(&src, &dst, &pw))
                .await
                .map_err(|e| format!("Ошибка шифрования: {e}"))?;
            let _ = std::fs::remove_file(&download_target);
            enc_res?;
        }

        emit(&on_event, "done", "Бэкап успешно создан и сохранён", transferred, total);
        Ok(())
    }
    .await;

    // Всегда чистим временные файлы на сервере
    let _ = exec_cmd(&handle, &format!("rm -rf {stage} {archive} /tmp/vapernal-tar-{id}.err")).await;
    let _ = handle.disconnect(Disconnect::ByApplication, "", "en").await;

    result?;
    Ok(new_fp)
}

pub async fn restore_backup(
    server: Server,
    expected_fp: Option<String>,
    password_override: Option<String>,
    local_path: String,
    archive_password: Option<String>,
    restore_databases: bool,
    install_packages: bool,
    on_event: Channel<BackupEvent>,
) -> Result<Option<String>, String> {
    let encrypted = is_encrypted_file(&local_path)?;
    let mut temp_decrypted: Option<std::path::PathBuf> = None;
    let upload_path = if encrypted {
        let pw = archive_password.filter(|s| !s.is_empty()).ok_or("NEED_ARCHIVE_PASSWORD")?;
        emit(&on_event, "decrypt", "Расшифровка архива бэкапа…", 0, 0);
        let src = std::path::PathBuf::from(&local_path);
        let tmp = std::env::temp_dir().join(format!("vapernal-dec-{}.tar.gz", uuid::Uuid::new_v4()));
        let tmp_clone = tmp.clone();
        tokio::task::spawn_blocking(move || decrypt_file(&src, &tmp_clone, &pw))
            .await
            .map_err(|e| format!("Ошибка расшифровки: {e}"))??;
        let p = tmp.to_string_lossy().to_string();
        temp_decrypted = Some(tmp);
        p
    } else {
        local_path.clone()
    };

    emit(&on_event, "connect", "Подключение к серверу…", 0, 0);
    let (handle, new_fp) = match open_authenticated_handle(&server, expected_fp, password_override).await {
        Ok(res) => res,
        Err(e) => {
            if let Some(t) = temp_decrypted {
                let _ = std::fs::remove_file(t);
            }
            return Err(e);
        }
    };

    let id = uuid::Uuid::new_v4().to_string();
    let stage = format!("/tmp/vapernal-rst-{id}");
    let archive = format!("/tmp/vapernal-rst-{id}.tar.gz");

    let result = async {
        // 1. Загружаем архив на сервер по SFTP
        let mut local = tokio::fs::File::open(&upload_path)
            .await
            .map_err(|e| format!("Не удалось открыть файл бэкапа: {e}"))?;
        let total = local.metadata().await.map(|m| m.len()).unwrap_or(0);

        emit(&on_event, "upload", "Загрузка бэкапа на сервер…", 0, total);
        let sftp = open_sftp(&handle).await?;
        let mut remote = sftp
            .open_with_flags(
                &archive,
                OpenFlags::CREATE | OpenFlags::TRUNCATE | OpenFlags::WRITE,
            )
            .await
            .map_err(|e| format!("Не удалось загрузить файл на сервер: {e}"))?;

        let mut buf = vec![0u8; 64 * 1024];
        let mut transferred: u64 = 0;
        loop {
            let n = local
                .read(&mut buf)
                .await
                .map_err(|e| format!("Ошибка чтения файла бэкапа: {e}"))?;
            if n == 0 {
                break;
            }
            remote
                .write_all(&buf[..n])
                .await
                .map_err(|e| format!("Ошибка передачи данных: {e}"))?;
            transferred += n as u64;
            emit(&on_event, "upload", "Загрузка бэкапа на сервер…", transferred, total);
        }
        remote
            .flush()
            .await
            .map_err(|e| format!("Ошибка завершения загрузки: {e}"))?;
        let _ = remote.shutdown().await;
        let _ = sftp.close().await;

        // 2. Распаковываем во временную папку и проверяем manifest.json (совместимость ОС)
        emit(&on_event, "check", "Проверка совместимости ОС…", transferred, total);
        let check_cmd = format!(
            r#"
mkdir -p {stage}
tar -xzf {archive} -C {stage}
TGT_OS=$(. /etc/os-release 2>/dev/null && printf '%s' "$ID" || echo unknown)
TGT_PRETTY=$(. /etc/os-release 2>/dev/null && printf '%s' "$PRETTY_NAME" || uname -sr)
SRC_OS=""
SRC_PRETTY=""
if [ -f "{stage}/meta/manifest.json" ]; then
  SRC_OS=$(grep -o '"os_id"[[:space:]]*:[[:space:]]*"[^"]*"' "{stage}/meta/manifest.json" | head -n1 | cut -d'"' -f4)
  SRC_PRETTY=$(grep -o '"os_pretty"[[:space:]]*:[[:space:]]*"[^"]*"' "{stage}/meta/manifest.json" | head -n1 | cut -d'"' -f4)
fi
echo "TGT_OS=$TGT_OS"
echo "TGT_PRETTY=$TGT_PRETTY"
echo "SRC_OS=$SRC_OS"
echo "SRC_PRETTY=$SRC_PRETTY"
"#
        );
        let (code, check_out, check_err) = exec_cmd(&handle, &check_cmd).await?;
        if code != 0 {
            return Err(format!("Ошибка распаковки бэкапа: {check_err}"));
        }
        let mut src_os = String::new();
        let mut tgt_os = String::new();
        let mut src_pretty = String::new();
        let mut tgt_pretty = String::new();
        for line in check_out.lines() {
            if let Some(v) = line.strip_prefix("SRC_OS=") {
                src_os = v.trim().to_string();
            } else if let Some(v) = line.strip_prefix("TGT_OS=") {
                tgt_os = v.trim().to_string();
            } else if let Some(v) = line.strip_prefix("SRC_PRETTY=") {
                src_pretty = v.trim().to_string();
            } else if let Some(v) = line.strip_prefix("TGT_PRETTY=") {
                tgt_pretty = v.trim().to_string();
            }
        }
        if !src_os.is_empty() && !tgt_os.is_empty() && src_os != tgt_os {
            emit(
                &on_event,
                "warn",
                format!("⚠ ОС отличается: бэкап ({src_pretty}) → сервер ({tgt_pretty})"),
                transferred,
                total,
            );
        }

        // 3. По желанию доустанавливаем пакеты из списка
        if install_packages {
            emit(&on_event, "packages", "Установка пакетов из списка бэкапа…", transferred, total);
            let pkg_cmd = format!(
                r#"
if [ -s "{stage}/meta/packages-apt.txt" ] && command -v apt-get >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq >/dev/null 2>&1 || true
  while IFS= read -r pkg; do
    [ -n "$pkg" ] && apt-get install -y -qq "$pkg" >/dev/null 2>&1 || true
  done < "{stage}/meta/packages-apt.txt"
elif [ -s "{stage}/meta/packages-apk.txt" ] && command -v apk >/dev/null 2>&1; then
  xargs -r apk add --no-cache < "{stage}/meta/packages-apk.txt" >/dev/null 2>&1 || true
fi
"#
            );
            let _ = exec_cmd(&handle, &pkg_cmd).await;
        }

        // 4. Копируем файлы и конфиги (пропуская метаданные и системные виртуальные ФС)
        emit(&on_event, "extract", "Восстановление файлов и конфигураций…", transferred, total);
        let apply_cmd = format!(
            r#"
for item in "{stage}"/*; do
  name=$(basename "$item")
  case "$name" in
    meta|db|docker|proc|sys|dev|run|tmp|mnt|media|lost+found|swapfile|swap.img)
      continue
      ;;
  esac
  if [ -d "$item" ]; then
    mkdir -p "/$name"
    cp -a "$item/." "/$name/" 2>/dev/null || true
  fi
done
if [ -s "{stage}/meta/crontab.txt" ]; then
  crontab "{stage}/meta/crontab.txt" 2>/dev/null || true
fi
if command -v systemctl >/dev/null 2>&1; then
  systemctl daemon-reload 2>/dev/null || true
fi
"#
        );
        let (code, _, err) = exec_cmd(&handle, &apply_cmd).await?;
        if code != 0 {
            return Err(format!("Ошибка восстановления файлов: {err}"));
        }

        // 5. По желанию восстанавливаем дампы БД
        if restore_databases {
            emit(&on_event, "databases", "Импорт дампов баз данных…", transferred, total);
            let db_cmd = format!(
                r#"
if [ -s "{stage}/db/mysql-all.sql" ] && command -v mysql >/dev/null 2>&1; then
  mysql < "{stage}/db/mysql-all.sql" 2>/dev/null || true
fi
if [ -s "{stage}/db/postgres-all.sql" ] && command -v psql >/dev/null 2>&1; then
  su - postgres -c "psql -f {stage}/db/postgres-all.sql" 2>/dev/null || psql -f "{stage}/db/postgres-all.sql" 2>/dev/null || true
fi
"#
            );
            let _ = exec_cmd(&handle, &db_cmd).await;
        }

        emit(&on_event, "done", "Восстановление завершено", total, total);
        Ok(())
    }
    .await;

    if let Some(t) = temp_decrypted {
        let _ = std::fs::remove_file(t);
    }
    let _ = exec_cmd(&handle, &format!("rm -rf {stage} {archive}")).await;
    let _ = handle.disconnect(Disconnect::ByApplication, "", "en").await;

    result?;
    Ok(new_fp)
}
