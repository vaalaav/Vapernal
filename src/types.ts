export type AuthType = "password" | "key";

export interface ServerSummary {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  auth_type: AuthType;
  provider: string;
  country: string;
  tags: string[];
  notes: string;
  expires_at: string | null;
  created_at: number;
  updated_at: number;
  last_connected: number | null;
}

export interface Server extends ServerSummary {
  password: string | null;
  private_key: string | null;
  passphrase: string | null;
}

export interface ImportReport {
  added: number;
  updated: number;
  skipped: number;
  total: number;
}

export interface SftpEntry {
  name: string;
  path: string;
  is_dir: boolean;
  is_symlink: boolean;
  size: number;
  modified: number | null;
  permissions: string;
}

export interface TransferProgress {
  transferred: number;
  total: number;
}

export interface BackupEvent {
  phase: string;
  message: string;
  transferred: number;
  total: number;
}

export interface BackupFsEntry {
  name: string;
  path: string;
  is_dir: boolean;
  size: number;
}

export interface ServerInspectInfo {
  os_pretty: string;
  os_id: string;
  arch: string;
  is_root: boolean;
  has_docker: boolean;
  has_mysql: boolean;
  has_postgres: boolean;
  existing_dirs: string[];
  data_bytes: number;
  configs_bytes: number;
  docker_bytes: number;
  full_root_bytes: number;
}

export interface ServerBackupOptions {
  include_data: boolean;
  include_configs: boolean;
  include_packages: boolean;
  include_docker: boolean;
  include_databases: boolean;
  include_full_root: boolean;
  custom_paths: string[];
}

export type SshEvent =
  | { event: "data"; data: string }
  | { event: "closed"; reason: string | null };

export type VaultStatus = "new" | "locked" | "unlocked";

export type SortKey = "name" | "host" | "provider" | "country" | "expires_at" | "last_connected" | "created_at";
export type GroupKey = "none" | "provider" | "country";

export function emptyServer(): Server {
  return {
    id: "",
    name: "",
    host: "",
    port: 22,
    username: "root",
    auth_type: "password",
    password: "",
    private_key: "",
    passphrase: "",
    provider: "",
    country: "",
    tags: [],
    notes: "",
    expires_at: null,
    created_at: 0,
    updated_at: 0,
    last_connected: null,
  };
}
