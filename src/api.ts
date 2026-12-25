import { invoke, Channel } from "@tauri-apps/api/core";
import type {
  BackupEvent,
  BackupFsEntry,
  ImportReport,
  Server,
  ServerBackupOptions,
  ServerInspectInfo,
  ServerSummary,
  SftpEntry,
  SshEvent,
  TransferProgress,
  VaultStatus,
} from "./types";

export const api = {
  vaultStatus: () => invoke<VaultStatus>("vault_status"),
  vaultCreate: (password: string) => invoke<void>("vault_create", { password }),
  vaultUnlock: (password: string) => invoke<void>("vault_unlock", { password }),
  vaultLock: () => invoke<void>("vault_lock"),
  vaultChangePassword: (oldPassword: string, newPassword: string) =>
    invoke<void>("vault_change_password", { oldPassword, newPassword }),

  serversList: () => invoke<ServerSummary[]>("servers_list"),
  serverGet: (id: string) => invoke<Server>("server_get", { id }),
  serverSave: (server: Server) => invoke<ServerSummary>("server_save", { server }),
  serverDelete: (id: string) => invoke<void>("server_delete", { id }),
  serverDuplicate: (id: string) => invoke<ServerSummary>("server_duplicate", { id }),
  knownHostForget: (id: string) => invoke<void>("known_host_forget", { id }),

  historyList: () => invoke<string[]>("history_list"),
  historyAdd: (command: string) => invoke<string[]>("history_add", { command }),
  historyRemove: (command: string) => invoke<string[]>("history_remove", { command }),

  readTextFile: (path: string) => invoke<string>("read_text_file", { path }),

  backupExport: (path: string, password: string, includeSecrets: boolean) =>
    invoke<number>("backup_export", { path, password, includeSecrets }),
  backupImport: (path: string, password: string, mode: "merge" | "replace") =>
    invoke<ImportReport>("backup_import", { path, password, mode }),

  sshConnect: (
    sessionId: string,
    serverId: string,
    cols: number,
    rows: number,
    onEvent: Channel<SshEvent>,
    password: string | null = null
  ) => invoke<void>("ssh_connect", { sessionId, serverId, cols, rows, onEvent, password }),
  sshWrite: (sessionId: string, data: string) => invoke<void>("ssh_write", { sessionId, data }),
  sshResize: (sessionId: string, cols: number, rows: number) =>
    invoke<void>("ssh_resize", { sessionId, cols, rows }),
  sshDisconnect: (sessionId: string) => invoke<void>("ssh_disconnect", { sessionId }),

  sftpConnect: (sessionId: string, serverId: string, password: string | null = null) =>
    invoke<string>("sftp_connect", { sessionId, serverId, password }),
  sftpDisconnect: (sessionId: string) => invoke<void>("sftp_disconnect", { sessionId }),
  sftpList: (sessionId: string, path: string) =>
    invoke<[string, SftpEntry[]]>("sftp_list", { sessionId, path }),
  sftpMkdir: (sessionId: string, path: string) => invoke<void>("sftp_mkdir", { sessionId, path }),
  sftpRename: (sessionId: string, oldPath: string, newPath: string) =>
    invoke<void>("sftp_rename", { sessionId, oldPath, newPath }),
  sftpDelete: (sessionId: string, path: string, isDir: boolean) =>
    invoke<void>("sftp_delete", { sessionId, path, isDir }),
  sftpDownload: (
    sessionId: string,
    remotePath: string,
    localPath: string,
    onProgress: Channel<TransferProgress>
  ) => invoke<void>("sftp_download", { sessionId, remotePath, localPath, onProgress }),
  sftpUpload: (
    sessionId: string,
    localPath: string,
    remotePath: string,
    onProgress: Channel<TransferProgress>
  ) => invoke<void>("sftp_upload", { sessionId, localPath, remotePath, onProgress }),

  localHome: () => invoke<string>("local_home"),
  localDrives: () => invoke<string[]>("local_drives"),
  localParent: (path: string) => invoke<string>("local_parent", { path }),
  localList: (path: string) => invoke<[string, SftpEntry[]]>("local_list", { path }),
  localMkdir: (path: string) => invoke<void>("local_mkdir", { path }),
  localRename: (oldPath: string, newPath: string) =>
    invoke<void>("local_rename", { oldPath, newPath }),
  localDelete: (path: string, isDir: boolean) => invoke<void>("local_delete", { path, isDir }),

  serverBackupInspect: (serverId: string, password: string | null = null) =>
    invoke<ServerInspectInfo>("server_backup_inspect", { serverId, password }),
  serverBackupListDir: (serverId: string, path: string, password: string | null = null) =>
    invoke<BackupFsEntry[]>("server_backup_list_dir", { serverId, path, password }),
  serverBackupIsEncrypted: (localPath: string) =>
    invoke<boolean>("server_backup_is_encrypted", { localPath }),
  serverBackupCreate: (
    serverId: string,
    options: ServerBackupOptions,
    localPath: string,
    archivePassword: string | null,
    password: string | null,
    onEvent: Channel<BackupEvent>
  ) =>
    invoke<void>("server_backup_create", {
      serverId,
      options,
      localPath,
      archivePassword,
      password,
      onEvent,
    }),
  serverBackupRestore: (
    serverId: string,
    localPath: string,
    archivePassword: string | null,
    restoreDatabases: boolean,
    installPackages: boolean,
    password: string | null,
    onEvent: Channel<BackupEvent>
  ) =>
    invoke<void>("server_backup_restore", {
      serverId,
      localPath,
      archivePassword,
      restoreDatabases,
      installPackages,
      password,
      onEvent,
    }),
};

export function errMsg(e: unknown): string {
  if (typeof e === "string") return e;
  if (e && typeof e === "object" && "message" in e) return String((e as any).message);
  return String(e);
}

export function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
