<div align="center">
  <img src="./src-tauri/icons/128x128@2x.png" width="96" height="96" alt="Collie icon" />
  <h1>Collie</h1>
  <p><strong>A native macOS menu-bar GitLab board, MR workspace, time tracker, and weekly report generator.</strong></p>

  <p>
    <strong>English</strong> · <a href="./README.zh-CN.md">简体中文</a>
  </p>

  <p>
    <img src="https://img.shields.io/badge/macOS-Native-111827?style=flat-square" alt="macOS" />
    <img src="https://img.shields.io/badge/Tauri-v2-24C8DB?style=flat-square" alt="Tauri v2" />
    <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square" alt="React 19" />
    <img src="https://img.shields.io/badge/Rust-Backend-DEA584?style=flat-square" alt="Rust" />
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-Apache--2.0-4F46E5?style=flat-square" alt="Apache-2.0 License" /></a>
  </p>
</div>

---

## Overview

**Collie** sits quietly in the macOS menu bar and expands into a full desktop workspace whenever you need to herd issues across multiple GitLab projects—without leaving a dozen browser tabs open. Built with Tauri v2, Rust, and React 19, it uses a cache-first, zero-polling architecture designed to stay fast and resilient across intranet/VPN GitLab instances.

## Features

- **Menu-Bar Popover & Desktop Workspace**
  - Click the menu-bar icon (or press `Alt+Shift+K`) for a compact popover that auto-hides on blur, or expand into a full desktop Kanban window with smooth window transitions and optional pin-on-top.
- **Faithful Multi-Project GitLab Boards**
  - Mirrors all five GitLab board list types (`backlog`, `label`, `milestone`, `assignee`, `closed`) and writes back column moves accurately—including scoped `::` label exclusivity and reopening closed issues.
  - Supports per-project completion threshold columns (`doneLabels`), milestone progress bars with segmented status colors, `Mine / All` scope switching, searchable member/unassigned filtering, and cross-project overview tabs.
- **Resizable Issue & MR Detail Drawer**
  - Edit assignees (auto-dismissing `@me` todos on handoff), milestone, and board column directly from the drawer.
  - Authenticated proxy for private GitLab `/uploads/...` images with click-to-zoom lightbox preview.
  - Read and post Markdown comments, merge open MRs with inline squash / delete-source-branch confirmation, and log spent time using quick pills or a numeric + unit (`m / h / d`) picker.
- **`@me` Inbox & Missing-Time Guardrails**
  - Live menu-bar `@N` badge and popover inbox, with on-demand remote fetching even for todos belonging to unconfigured GitLab projects.
  - Flags missing spent time on every active/completed issue card while scoping top-bar counters, the batch logging modal, and drag-to-done reminders strictly to issues assigned to you.
- **Weekly Report Generator (Codex CLI / OpenAI API / Local)**
  - Automatic lookback date ranges (`Last 7 Days`, `This Week`, `Last Week`, `Last 14 Days`) plus custom dates.
  - Per-project workflow label filtering (with `Done Only` / `Include Active` presets) and strict assignee-only filtering in personal mode—even for projects where you are a manager.
  - Supports local **Codex CLI** (`codex exec -m <model>`) and **OpenAI-compatible APIs** with live model discovery, searchable model picker, and connection testing. Automatically falls back (`Codex → OpenAI API → Local Markdown`) when `codex` is unavailable.
- **Intranet & Privacy Ready**
  - Private/LAN GitLab URLs automatically bypass local HTTP proxies for smooth zero-trust VPN access, while public AI endpoints follow system proxy settings.
  - Built-in SQLite cache (`~/.collie/collie.db`), macOS Keychain secret storage (with `0600` fallback), and an offline-capable **Demo Mode**.

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Alt + Shift + K` | Toggle Collie window (configurable in Settings) |
| `⌘ + K` | Quick search by `#issue`, `!mr`, keyword, or unassigned issues |
| `⌘ + R` | Sync active project / overview |
| `⌘ + Enter` | Submit comment in the detail drawer |
| `Esc` | Dismiss lightbox → dropdown → modal → drawer → popover |

## Quick Start

### Prerequisites

- **macOS** (Apple Silicon or Intel) with Xcode Command Line Tools
- **Node.js** 20+ and **pnpm**
- **Rust** toolchain (`rustup` / `cargo`)

### Development

```bash
git clone https://github.com/haowfive/Collie.git
cd Collie
pnpm install
pnpm tauri dev
```

### Run Tests

```bash
# Frontend unit tests (Vitest)
pnpm test

# Rust backend unit tests
cargo test --manifest-path src-tauri/Cargo.toml
```

### Build & Install macOS `.app`

```bash
pnpm tauri build --bundles app
```

The bundle is generated at `src-tauri/target/release/bundle/macos/Collie.app`. To ad-hoc sign and install locally:

```bash
APP="src-tauri/target/release/bundle/macos/Collie.app"
xattr -cr "$APP"
codesign --force --deep --sign - "$APP"
rm -rf /Applications/Collie.app
mv "$APP" /Applications/Collie.app
open /Applications/Collie.app
```

## Project Structure

```text
Collie/
├── src/                        # React 19 + TypeScript + Tailwind CSS v4 frontend
│   ├── components/             # TopBar, CompactPopover, IssueBoard, OverviewPage,
│   │                           # MilestoneBar, MrList, DetailDrawer, WeeklyReportModal,
│   │                           # SettingsModal, QuickSearchModal, SlidingTabs, etc.
│   ├── services/               # Tauri IPC bridge & Demo mock bridge
│   ├── stores/                 # Zustand application store
│   └── utils/                  # Board classification, time formatting, search & tests
└── src-tauri/                  # Rust + Tauri v2 native backend
    └── src/
        ├── providers/          # GitLab v4 API client, board diff engine, image proxy
        ├── ai_runner.rs        # Weekly report prompts, OpenAI API & Codex CLI runner
        ├── cache.rs            # SQLite local cache (~/.collie/collie.db)
        ├── secrets.rs          # macOS Keychain & 0600 fallback secret store
        ├── time_tracker.rs     # Spent time parsing & suggestion engine
        ├── window.rs           # macOS tray, popover/expanded window morphing
        └── lib.rs              # Tauri command handlers & app bootstrap
```

## Local Data & Security

- Credentials (GitLab Personal Access Tokens & AI API keys) are stored in the **macOS Keychain** (`com.collie.app`), with an owner-only (`0600`) fallback at `~/.collie/.secrets.json` when Keychain access is unavailable.
- Settings and offline project snapshots are stored locally in `~/.collie/collie.db`.
- Collie makes no telemetry requests; network calls go exclusively to the GitLab hosts and AI endpoints you explicitly configure.

## License

Licensed under the [Apache License 2.0](./LICENSE).
