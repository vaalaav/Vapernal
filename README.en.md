# Vapernal

[Русский](README.md) | **English**

Desktop SSH client and server manager built with **Tauri 2**, **Rust**, **React**, and **TypeScript**.

## Download

Ready-to-use installers for Windows (x64) are available in **[Releases](https://github.com/vaalaav/Vapernal/releases)**.

## Screenshots

### Lock screen
![Vapernal lock screen](login%20windows.jpg)

### Servers list (grid view)
![Servers list in grid view](main%20windows%20tabs.jpeg)

### Servers list (table view)
![Servers list in table view](main%20windows%20list.jpeg)

### Dual-pane SFTP manager
![Vapernal SFTP manager](sftp%20window.jpg)

### SSH terminal
![Vapernal SSH terminal](terminal%20windows.jpg)

## Features

- **Server management**: add, edit, duplicate, and delete hosts; grid and table views; search, sorting, and grouping (by provider or country with flag icons).
- **Expiration tracking**: expiration date field with visual highlighting for servers approaching renewal.
- **SSH terminal**: built-in terminal powered by `xterm.js` and `russh` with tabs, password or private key authentication (including passphrase), dynamic window resizing, and TOFU host key verification.
- **SFTP manager**: built-in file manager with dual-pane mode (local PC and remote server), upload, download, rename, and delete operations.
- **Command history**: stores up to 500 recent commands inside the encrypted vault.
- **Encrypted Vault**: all servers and credentials are stored locally with `Argon2` + `AES-256-GCM` encryption under a master password, with manual lock and password change support.
- **Encrypted backups**: export and import encrypted backup files (with or without secrets).
- **Customizable UI**: custom window titlebar, **Dark / Light** theme switcher, and **RU / EN** interface localization.

## Tech Stack

- **Backend**: Rust, Tauri 2, `russh`, `tokio`, `argon2`, `aes-gcm`, `zeroize`
- **Frontend**: React 18, TypeScript, Vite, `@xterm/xterm`, `flag-icons`

## Build Requirements

- [Node.js](https://nodejs.org/) (18+) and npm
- [Rust](https://www.rust-lang.org/) (stable)
- System prerequisites for [Tauri 2](https://v2.tauri.app/start/prerequisites/) (on Windows: WebView2 and Visual Studio Build Tools with C++)

## Development and Build

```bash
# Install dependencies
npm install

# Run in development mode
npm run tauri dev

# Build release installer (Windows NSIS)
npm run tauri build
```

## License

This project is licensed under the **[PolyForm Strict License 1.0.0](LICENSE)**.

- **Allowed**: free use for personal and noncommercial purposes.
- **Prohibited**: distribution, copying code for reuse, modification, and creating forks or derivative works without written permission from the copyright holder.
