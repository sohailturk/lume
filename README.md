# Lume

A lightweight, Windows-first desktop reader for technical books and documents.

Lume is built for reading with code: clean typography, syntax-highlighted code blocks, persistent reading positions, highlights and notes, and fast local search. It supports **EPUB**, **Markdown**, **MOBI**, **AZW3 (KF8)**, **FB2**, **CBZ**, and **TXT** files.

> **DRM-free content only.** Lume does not support or remove DRM.

## Features

- **Multiple formats** — read DRM-free EPUB, Markdown, MOBI6, AZW3 (KF8), FB2, CBZ comics, and plain-text TXT files in one reader.
- **Developer-friendly code blocks** — horizontal scrolling without wrapping, JetBrains Mono, and Shiki syntax highlighting with a clean fallback for unknown languages.
- **Themes and typography** — Light, Sepia, Dark, and OLED themes with adjustable font family, size, line height, and reading width. Fonts are bundled locally.
- **Local library** — imported books, reading progress, and preferences are stored locally in SQLite.
- **Highlights and notes** — highlight text, add notes, change colors, jump between annotations, and export highlights as Markdown.
- **Search** — in-book search for text formats and fast library search across book titles, authors, highlights, and notes.
- **Reading modes** — paginated and scrolled reading, a table of contents, fullscreen mode, and a collapsible top bar.
- **Safe rendering** — book scripts are blocked, Markdown raw HTML is disabled, and rendered Markdown is sanitized and isolated in Shadow DOM.

## Supported formats

| Format | Notes |
| --- | --- |
| EPUB | Reflowable EPUB 2/3, DRM-free |
| Markdown (`.md`) | Local images and a generated H1–H3 table of contents |
| MOBI / AZW3 | MOBI6 and KF8, DRM-free |
| FB2 | FictionBook XML |
| CBZ | Fixed-layout comic pages; text search and highlighting are unavailable |
| TXT | Rendered strictly as literal plain text; no table of contents or cover |

PDF is not supported.

## Tech stack

- **Shell:** Tauri v2 with a native WebView2 window
- **Frontend:** React 19, TypeScript, Vite
- **Styling:** Tailwind CSS for app chrome only; reader content uses scoped styles and Shadow DOM
- **Reading engines:** vendored `foliate-js`, `markdown-it`, Shiki, and DOMPurify
- **Storage:** SQLite via `rusqlite` with FTS5 full-text search
- **State:** Zustand
- **Testing:** Vitest, Rust `cargo test`, and WebdriverIO E2E tests

## Getting started

### Prerequisites

- Windows 10 or 11 with the Microsoft Edge WebView2 Runtime
- Node.js LTS and pnpm (`corepack enable`)
- Rust with the MSVC toolchain (`rustup default stable-x86_64-pc-windows-msvc`)
- Visual Studio Build Tools with the **Desktop development with C++** workload

### Development

```powershell
git clone https://github.com/sohailturk/lume.git
cd lume
pnpm install
pnpm tauri dev
```

### Production build

```powershell
pnpm tauri build
```

This creates the release executable and NSIS installer under `src-tauri/target/release/`. The first build downloads the required Tauri build tools and takes a few minutes.

## Testing

```powershell
pnpm tsc --noEmit
pnpm vitest run
cargo test --manifest-path src-tauri/Cargo.toml
pnpm test:e2e
```

End-to-end tests run on Windows using WebdriverIO, `tauri-driver`, and a matching `msedgedriver`.

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+O` | Open a book |
| `Ctrl+F` | Search in the current book |
| `Ctrl+L` | Open the library and focus search |
| `F11` | Toggle fullscreen |
| `Esc` | Close the active panel, or exit fullscreen |
| `←` / `→` | Previous / next page when the reader is focused |

Shortcuts are disabled while typing in an input or editable field.

## Data and privacy

Lume works entirely offline. There is no account, telemetry, or cloud sync.

- Library data, progress, settings, annotations, and search indexes are stored in `lume.db` under `%APPDATA%\com.lume.reader\`.
- Extracted covers are stored in the adjacent `covers/` directory.
- Book files are not copied. Lume stores their paths in the library; if a file moves, use **Locate file…** to relink it.

## Project structure

```text
src/                  React application, reader components, stores, and utilities
src-tauri/            Tauri + Rust backend, SQLite migrations, and commands
src/vendor/foliate-js/ Pinned vendored ebook engine
fixtures/             Deterministic sample books for development and tests
e2e/                  WebdriverIO end-to-end tests
scripts/              Fixture builders, tooling, and verification scripts
```

## Limitations

- Windows is the primary supported platform.
- DRM-protected files are not supported and are never decrypted.
- CBZ files are fixed-layout image pages, so text search, highlights, and reflow are unavailable.
- TXT files have no metadata, cover, or table of contents.
- The NSIS installer assumes WebView2 is available on the system.
