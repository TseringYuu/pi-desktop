<div align="center">

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/logo-light.svg" />
    <img src="docs/assets/logo-dark.svg" alt="pi desktop" width="178" height="52" />
  </picture>
</p>

**纯粹、轻量、原生的 Pi 桌面端（Pi CLI / Pi Coding Agent 桌面客户端）**

[![CI](https://github.com/TseringYuu/pi-desktop/actions/workflows/ci.yml/badge.svg)](https://github.com/TseringYuu/pi-desktop/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![支持 Pi CLI](https://img.shields.io/badge/%E6%94%AF%E6%8C%81%20Pi%20CLI-v1.12.0-3b82f6.svg)](https://pi.dev)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows%20%7C%20Linux-1f2937.svg)](#下载与安装)

[English](README.md) · **简体中文** · [官网](https://pi-desktop.aiware.store/zh/)

</div>

`pi desktop` 是专为 [Pi CLI / Pi Coding Agent](https://pi.dev)（`@earendil-works/pi-coding-agent`）打造的开源原生 **Pi 桌面端**，100% 映射并复用你本机 `~/.pi/agent` 的全部原生能力——配置、会话、模型、MCP、Skills、自定义提示词与快捷键完全互通，对终端 `pi` 零污染。

<p align="center">
  <img src="docs/assets/preview-zh.png" alt="pi desktop 纯深色全景实机界面" width="100%" />
</p>

---

## 下载与安装

- **macOS（Apple Silicon / Intel）**：前往 [GitHub Releases](https://github.com/TseringYuu/pi-desktop/releases) 下载已通过 Apple Developer ID 签名与公证的 `.dmg` 安装包（同时提供 `.app.tar.gz`）即可直接打开使用。
- **Windows（x64）**：前往 [GitHub Releases](https://github.com/TseringYuu/pi-desktop/releases) 下载 NSIS（`-setup.exe`）或 MSI（`.msi`）安装包（当前未签名，如遇 SmartScreen 提示可点击「更多信息 → 仍要运行」，并对照 `SHA256SUMS.txt` 校验）。
- **Linux（x64）**：前往 [GitHub Releases](https://github.com/TseringYuu/pi-desktop/releases) 下载 `.deb`、`.rpm` 或 `.AppImage` 安装包（附 `SHA256SUMS.txt` 校验）。
- **开箱即用**：首次启动时自动检测本机是否已安装 [**Pi CLI**](https://pi.dev)；若尚未安装，将自动为你安装官方 Pi CLI 及所需运行时，无需手动配置环境。

<details>
<summary>从源码构建（macOS / Windows / Linux）</summary>

**macOS / Linux：**

```bash
pnpm install
./scripts/dev.sh              # 本地热重载运行
./scripts/build-app.sh --dmg  # 构建 macOS .app 与 .dmg
./scripts/build-linux.sh      # 构建 Linux .deb、.rpm 与 .AppImage
```

**Windows（PowerShell）：**

```powershell
pnpm install
.\scripts\dev.ps1             # 本地热重载运行
.\scripts\build-windows.ps1   # 构建 NSIS (.exe) 与 MSI (.msi) 安装包
```

更多架构细节、自动化测试与安全边界说明见 [docs/architecture.md](docs/architecture.md) 与 [SECURITY.md](SECURITY.md)。

</details>

---

## 开放桌面 SDK

`pi desktop` 采用极简设计，但拥有巨大的扩展潜力——你可以根据自己的工作流自由定制专属工作台、视觉皮肤或交互细节。无需触碰应用源码，只需直接对 `pi desktop` 说一句 **「为本机 pi desktop 加入 xxx 功能」**，即可通过开放的桌面 SDK 实时生成并热加载生效（随时可按 `⌘⇧E` / `Ctrl+Shift+E` 开关或一键切入安全模式）。

#### 自定义 3D 建模工作台（[`studio-3d-workbench`](examples/desktop-extensions/studio-3d-workbench)）

在界面中央挂载交互式 3D 参数化建模工作台（支持拖拽旋转、缩放、着色 / 线框 / 透视视图与实时滑块调参），右侧保留 Pi 对话栏随时联动修改模型。

<p align="center">
  <img src="docs/assets/sdk-demo-3d-workbench-zh.png" alt="pi desktop SDK 演示 — 中央 3D 建模工作台" width="100%" />
</p>

#### 高度自定义皮肤 · 暖调纸感工业风（[`skin-atelier-paper`](examples/desktop-extensions/skin-atelier-paper)）

彻底重构整套界面的材质、配色与顶栏仪表——暖白棉纸底色、微点阵绘图背景、国际橘强调色与实时模型/开销遥测条；关闭扩展即可零残留恢复默认外观。

<p align="center">
  <img src="docs/assets/sdk-demo-atelier-paper-zh.png" alt="pi desktop SDK 演示 — 暖调纸感工业风皮肤" width="100%" />
</p>

更多插槽与 API 详见 [docs/desktop-sdk.md](docs/desktop-sdk.md)；也可直接将 [`examples/desktop-extensions/`](examples/desktop-extensions) 中的示例复制到 `~/.pi/agent/desktop-extensions/` 立即体验。

---

## 致敬 Pi

`pi desktop` 是一个独立的非官方社区开源项目，与 Mario Zechner 或 Earendil Works 无官方隶属关系。衷心致敬 [**Pi**](https://github.com/earendil-works/pi)（[pi.dev](https://pi.dev)）带来的克制、透明与高度可扩展的编程代理体验。

---

## 社区与友链

- [LINUX DO](https://linux.do) — 新一代综合社区，讨论、分享、共建

---

[贡献指南](CONTRIBUTING.md) · [安全说明](SECURITY.md) · [第三方声明](THIRD_PARTY_NOTICES.md) · [MIT License](LICENSE) © 2026 Tsering Yuu
