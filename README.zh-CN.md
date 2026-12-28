<div align="center">
  <img src="./src-tauri/icons/128x128@2x.png" width="96" height="96" alt="Collie 图标" />
  <h1>Collie</h1>
  <p><strong>原生 macOS 菜单栏 GitLab 多项目看板、MR 评审、工时填报与周报生成工作台。</strong></p>

  <p>
    <a href="./README.md">English</a> · <strong>简体中文</strong>
  </p>

  <p>
    <img src="https://img.shields.io/badge/macOS-Native-111827?style=flat-square" alt="macOS" />
    <img src="https://img.shields.io/badge/Tauri-v2-24C8DB?style=flat-square" alt="Tauri v2" />
    <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square" alt="React 19" />
    <img src="https://img.shields.io/badge/Rust-Backend-DEA584?style=flat-square" alt="Rust" />
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-Apache--2.0-4F46E5?style=flat-square" alt="Apache-2.0 协议" /></a>
  </p>
</div>

---

## 简介

**Collie** 是一款常驻 macOS 顶部菜单栏的研发工作台（Tauri v2 + Rust + React 19），用于集中处理多项目 GitLab Issue 看板、MR 评审合并、`@我` 消息回应、工时补录与周报整理。采用**本地缓存优先、零后台轮询**架构，面向多账号和内网/VPN GitLab 场景做了专门适配。

## 核心功能

- **顶部小看板与完整桌面工作台**
  - 点击菜单栏边牧图标或按全局快捷键（默认 `Alt+Shift+K`）呼出轻量化小看板，失焦自动收起；一键展开完整桌面看板，支持丝滑切换动画与窗口置顶。
- **1:1 同步多项目 GitLab 看板**
  - 原样映射 GitLab 五类看板列（`backlog` / `label` / `milestone` / `assignee` / `closed`），拖拽改列精准写回（支持 `::` 作用域标签互斥与重新打开已关闭 Issue）。
  - 支持按项目配置「完成起始列」（该列及右侧均计入完成）、Milestone 彩色进度条、`我的 / 全部` 切换、成员与「未指派」筛选，以及跨项目总览视图。
- **可调宽 Issue / MR 详情抽屉**
  - 支持直接修改指派人（转交给他人时自动消除 `@我` 提醒）、迭代与看板列。
  - 内置 GitLab 私有图片认证代理，支持点击图片全屏放大预览（Lightbox）。
  - 支持查看与回复 Markdown 评论、MR 合并确认（含 Squash / 删除源分支选项），以及快捷工时按钮 +「数值输入 + 单位选择（分钟/小时/天）」补录。
- **`@我` 消息中心与缺工时提醒**
  - 菜单栏实时展示 `@N` 未读角标；支持直接打开未配置项目的远端 `@我` 条目。
  - 所有缺工时 Issue 卡片均展示「缺工时」标识；顶部角标、批量补录弹窗与拖拽完成气泡严格只提醒**指派给你自己**的 Issue。
- **周报生成（Codex CLI / OpenAI 兼容接口 / 本地兜底）**
  - 默认自动倒推日期范围（支持 `近 7 天 / 本周 / 上周 / 近 14 天` 快捷切换与自定义日期）。
  - 支持按项目勾选真实流程标签（提供「仅完成 / 含进行中」快捷切换并持久记忆，排除无标签待办）；个人视角下哪怕是项目管理员也严格只汇总**指派给自己的 Issue**。
  - 支持调用本机 **Codex CLI**（`codex exec -m <模型>`）与 **OpenAI 兼容接口**，内置在线拉取模型、可搜索下拉选择与连接测试；当本机找不到 `codex` 时自动按 `OpenAI 接口 → 本地模板` 优雅回退。
  - 内置结构化个人周报格式（按项目自动汇总 `【X人日】`、模块分级编号，补充事项自动归入「其他：」）。
- **内网 VPN 友好与隐私安全**
  - 内网/局域网地址自动绕过本地代理（适配 Clash + 零信任 VPN 共存），公网 AI 接口自动走系统代理。
  - 凭证存入 macOS 钥匙串，离线缓存落盘 `~/.collie/collie.db`，内置开箱即用的**演示模式**。

## 快捷键

| 快捷键 | 功能 |
| --- | --- |
| `Alt + Shift + K` | 呼出 / 收起 Collie 窗口（可在设置中修改） |
| `⌘ + K` | 按 `#Issue号`、`!MR号`、关键词或「未指派」快速搜索 |
| `⌘ + R` | 刷新同步当前项目 / 总览 |
| `⌘ + Enter` | 在详情抽屉中发送评论 |
| `Esc` | 逐级关闭：图片预览 → 下拉菜单 → 弹窗 → 详情抽屉 → 小看板 |

## 快速开始

### 环境要求

- **macOS**（Apple Silicon 或 Intel）与 Xcode Command Line Tools
- **Node.js** 20+ 与 **pnpm**
- **Rust** 工具链（`rustup` / `cargo`）

### 本地开发

```bash
git clone https://github.com/haowfive/Collie.git
cd Collie
pnpm install
pnpm tauri dev
```

### 运行测试

```bash
# 前端单元测试（Vitest）
pnpm test

# Rust 后端单元测试
cargo test --manifest-path src-tauri/Cargo.toml
```

### 打包并安装 macOS `.app`

```bash
pnpm tauri build --bundles app
```

构建产物位于 `src-tauri/target/release/bundle/macos/Collie.app`，本地 ad-hoc 签名并安装到 `/Applications`：

```bash
APP="src-tauri/target/release/bundle/macos/Collie.app"
xattr -cr "$APP"
codesign --force --deep --sign - "$APP"
rm -rf /Applications/Collie.app
mv "$APP" /Applications/Collie.app
open /Applications/Collie.app
```

## 目录结构

```text
Collie/
├── src/                        # React 19 + TypeScript + Tailwind CSS v4 前端
│   ├── components/             # 顶栏、小看板、看板、总览、Milestone 进度条、
│   │                           # MR 列表、详情抽屉、周报弹窗、设置弹窗、滑动切换组件等
│   ├── services/               # Tauri IPC 桥接与演示模式 Mock
│   ├── stores/                 # Zustand 全局状态管理
│   └── utils/                  # 看板分类、工时换算、搜索与单元测试
└── src-tauri/                  # Rust + Tauri v2 原生后端
    └── src/
        ├── providers/          # GitLab v4 客户端、看板列变更计算、图片代理
        ├── ai_runner.rs        # 周报提示词、OpenAI 兼容接口与本机 Codex CLI 执行器
        ├── cache.rs            # SQLite 本地缓存（~/.collie/collie.db）
        ├── secrets.rs          # macOS 钥匙串与 0600 兜底密钥存储
        ├── time_tracker.rs     # 工时解析与参考时长估算
        ├── window.rs           # macOS 托盘与小看板/大看板平滑切换
        └── lib.rs              # Tauri IPC 命令注册与启动入口
```

## 本地存储与隐私

- GitLab Personal Access Token 与 AI API Key 优先存入 **macOS 钥匙串**（`com.collie.app`），无钥匙串环境自动回退到仅当前用户可读（`0600`）的 `~/.collie/.secrets.json`。
- 应用配置与项目离线快照保存在本地 `~/.collie/collie.db`。
- 不含任何遥测上报，所有网络请求仅发往你主动配置的 GitLab 与 AI 接口地址。

## 开源协议

本项目基于 [Apache License 2.0](./LICENSE) 开源。
