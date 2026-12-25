<div align="center">

<img src="app-icon.svg" alt="Vapernal" width="84" />

# Vapernal

[Русский](README.md) | **English**

Fast, free, and 100% local SSH client, dual-pane SFTP manager, and Linux server backup & restore tool for Windows.

[**⬇ Download latest release (Windows x64)**](https://github.com/vaalaav/Vapernal/releases/latest)

</div>

---

## Why Vapernal?

Most server tools are either stuck in the past when it comes to managing dozens of hosts, or lock basic features behind subscriptions, mandatory accounts, and cloud-stored credentials. **Vapernal** brings everything together in one lightweight native desktop app with no compromises:

| Feature | Vapernal | Cloud / subscription SSH clients | Classic console clients |
| :--- | :---: | :---: | :---: |
| Free personal use, no subscriptions | ✅ | ❌ (paywalls / limits) | ✅ |
| 100% local vault (no account, no cloud) | ✅ | ❌ | Partial |
| Strong vault encryption (`Argon2id` + `AES-256-GCM`) | ✅ | Plan-dependent | ❌ / basic |
| Tabbed SSH terminal + encrypted command history | ✅ | ✅ | ❌ / manual |
| Built-in dual-pane SFTP with drag-and-drop | ✅ | Often Pro-only | Separate app required |
| Linux server backup & restore (Docker, DBs, configs) | ✅ | ❌ | ❌ |
| Server expiration tracking with visual alerts | ✅ | ❌ | ❌ |
| Grouping by provider / country with flag icons | ✅ | Basic folders | ❌ |
| **Dark / Light** themes and **RU / EN** UI | ✅ | Partial | ❌ |

### Key Advantages

- **No accounts, no telemetry, no cloud lock-in** — all servers, passwords, SSH keys, and command history stay exclusively on your PC in an encrypted vault.
- **One tool instead of three** — SSH terminal, dual-pane SFTP manager, and Linux server backup/migration wizard inside a single window.
- **Fast and lightweight** — native **Rust** + **Tauri 2** backend uses significantly less memory and feels snappier than heavy Electron-based alternatives.
- **Built for managing many VPS nodes** — customizable table and grid views, instant search across all fields, sorting by renewal date, provider/country grouping, and one-click host duplication.

---

## Features

### 🔐 Encrypted Vault
- All data (hosts, passwords, private SSH keys, passphrases, host key fingerprints, and command history) is encrypted with **AES-256-GCM** using a key derived via **Argon2id**.
- One-click vault lock that cleanly closes all active SSH sessions.
- Change the master password right from Settings.
- Portable encrypted vault backups (`.vpbak`) with an option to include or exclude secrets, and **Merge** or **Replace** import modes.

### 🖥️ Server Management
- Switch between **grid (tiles)** and **table** views with customizable visible columns and column ordering.
- Instant search across name, address, provider, country, and tags.
- **7 sort modes** (name, IP, provider, country, expiration date, last connected, date added) in ascending or descending order.
- Filters and **grouping** by hosting provider or country with crisp flag icons.
- **Expiration tracking**: expiration date field with **orange highlighting** when renewal is 3 days away or less.
- Smart address input (`user@host:port`), notes, tags, host duplication, and quick action buttons (SSH, SFTP, Backup, Edit) directly on every row.

### ⚡ Built-in SSH Terminal
- Powered by `xterm.js` and the native Rust `russh` stack with multi-tab support and automatic window resizing.
- Supports password and private key authentication (paste inline or load from file, with `passphrase` support).
- **TOFU** host key verification (stores fingerprints and lets you reset a key after reinstalling a server).
- Built-in **command history** (up to 500 recent commands) stored securely inside the encrypted vault.
- Live **Dark / Light** theme switching applied immediately to open terminal tabs.

### 📂 Dual-pane SFTP Manager
- Full-featured file manager in its own tab with **dual-pane / single-pane** toggle (local PC and remote server side by side).
- Windows drive selector on the local pane, hidden files toggle, quick home and parent navigation.
- Upload and download with progress bars and **drag-and-drop** support between panes.
- Create folders, rename, delete, open, and copy full paths to the clipboard.

### 💾 Linux Server Backup & Restore
- Automatic **server inspection** over SSH: detects OS, architecture, root privileges, **Docker**, **MySQL/MariaDB**, and **PostgreSQL**.
- Live **estimated archive size** recalculation as you toggle backup options.
- Three smart presets: **Recommended**, **Configs & DB**, and **Full `/`** plus comma-separated custom folders.
- Captures projects & data (`/var/www`, `/opt`, `/srv`, `/home`, `/root`), configs & `cron` (`/etc`, `crontab`), installed package lists (`apt`/`rpm`/`apk`), Docker (containers, images, volumes), and database dumps.
- Optional **password encryption** (`AES-256-GCM`, `.vpe` format).
- Restore archives onto a target server with optional package installation and database dump import.

### 🎨 Interface & Localization
- Clean, modern UI with a custom frameless titlebar.
- Instant **Dark / Light** theme switching and **English / Russian** localization without restarting.

---

## Screenshots

> All screenshots use anonymized demo servers and RFC 5737 documentation IP addresses.

### Lock Screen
![Vapernal lock screen](screenshots/01-lock.png)

### Servers List (Grid View)
![Servers list — grid view](screenshots/02-servers-grid.png)

### Servers List (Table View)
![Servers list — table view](screenshots/03-servers-table.png)

### Built-in SSH Terminal
![Vapernal SSH terminal](screenshots/04-terminal.png)

### Dual-pane SFTP Manager
![Vapernal SFTP manager](screenshots/05-sftp.png)

### Linux Server Backup & Restore Wizard
![Vapernal server backup](screenshots/06-server-backup.png)

### Settings (Theme, Language, `.vpbak` Backup, Master Password)
![Vapernal settings](screenshots/07-settings.png)

---

## Security

- All credentials, SSH keys, and metadata stay **exclusively local**.
- The vault, `.vpbak` backups, and encrypted `.vpe` server archives all use **AES-256-GCM** with **Argon2id** key derivation.
- Sensitive values in memory are cleared using `zeroize`.
- Built-in **TOFU** host key verification protects against unexpected server key changes.

---

## Download

Ready-to-use installers for Windows (x64) are available in **[Releases](https://github.com/vaalaav/Vapernal/releases)**.

---

## License

This project is licensed under the **[PolyForm Strict License 1.0.0](LICENSE)**.

- **Allowed**: free use for personal and noncommercial purposes.
- **Prohibited**: distribution, copying code for reuse, modification, and creating forks or derivative works without written permission from the copyright holder.
