<div align="center">

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/logo-light.svg" />
    <img src="docs/assets/logo-dark.svg" alt="pi desktop" width="178" height="52" />
  </picture>
</p>

**纯粹、轻量、原生的 Pi CLI 桌面客户端**

[![CI](https://github.com/TseringYuu/pi-desktop/actions/workflows/ci.yml/badge.svg)](https://github.com/TseringYuu/pi-desktop/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Pi CLI Compat](https://img.shields.io/badge/Pi%20CLI-v1.10.0-3b82f6.svg)](https://pi.dev)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-1f2937.svg)](#下载与安装)

[English](README.md) · **简体中文**

</div>

`pi desktop` 100% 映射并复用你本机 [Pi CLI](https://pi.dev) 的全部原生能力——配置、会话、模型、MCP、Skills、自定义提示词与快捷键完全互通，对终端 `pi` 零污染，为你带来原生桌面体验。

<p align="center">
  <img src="docs/assets/preview-zh.png" alt="pi desktop 纯深色全景实机界面" width="100%" />
</p>

<p align="center">
  <sub><a href="https://YOUR_WEBSITE_URL">▶ 前往官网观看 60fps 完整演示视频 →</a></sub>
</p>

---

## 下载与安装

- **macOS（Apple Silicon / Intel）** 与 **Windows（x64）**：前往 [GitHub Releases](https://github.com/TseringYuu/pi-desktop/releases) 下载安装包（`.dmg` / `.exe` / `.msi`，附 `SHA256SUMS.txt` 校验）即可使用。
- **Linux**：提供实验性支持（从源码构建）。
- **开箱即用**：首次启动时自动检测本机是否已安装 [**Pi CLI**](https://pi.dev)；若尚未安装，将自动为你安装官方 Pi CLI 及所需运行时，无需手动配置环境。

> macOS 公证接入前，首次打开如遇 Gatekeeper 提示，执行以下命令放行：
>
> ```bash
> xattr -cr "/Applications/pi desktop.app"
> ```

<details>
<summary>从源码构建（macOS / Windows / Linux）</summary>

**macOS / Linux：**

```bash
pnpm install
./scripts/dev.sh              # 本地热重载运行
./scripts/build-app.sh --dmg  # 构建 macOS .app 与 .dmg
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

`pi desktop` 内置故障隔离的扩展宿主（`~/.pi/agent/desktop-extensions/`），开放 **22 个 UI 插槽（含中央工作台面板）、CSS 主题注入、工作区只读 `api.fs` 与自定义斜杠命令**，支持实时热重载与一键安全模式（`⌘⇧E` / `Ctrl+Shift+E`）。无需修改应用源码，直接向 Pi 描述想法，就能实时将桌面改造成任何专属工作台或皮肤：

#### 1. 中央 3D 建模工作台（[`studio-3d-workbench`](examples/desktop-extensions/studio-3d-workbench)）

通过 `layout.centerPanel` 在界面正中挂载交互式 3D 参数化建模视口（拖拽旋转、缩放、着色 / 线框 / 透视切换、参数滑块与 `/3d` 命令），右侧保留 Pi 对话栏实时联动调参。

<p align="center">
  <img src="docs/assets/sdk-demo-3d-workbench-zh.png" alt="pi desktop SDK 演示 — 中央 3D 建模工作台" width="100%" />
</p>

#### 2. 高度自定义皮肤 · 液态玻璃（[`skin-liquid-glass`](examples/desktop-extensions/skin-liquid-glass)）

通过全局样式注入与毛玻璃折射重构整套深色视觉，并利用 `chat.scrollToBottom` + `chat.turnLoading` 插槽将「回到底部」移至居中，在回复进行中于按钮边缘呈现流光加载动效。

<p align="center">
  <img src="docs/assets/sdk-demo-liquid-glass-zh.png" alt="pi desktop SDK 演示 — 液态玻璃皮肤" width="100%" />
</p>

#### 3. 高度自定义皮肤 · 暖调纸感工业风（[`skin-atelier-paper`](examples/desktop-extensions/skin-atelier-paper)）

彻底重构材质与色板——暖白棉纸底色、18px 绘图微点阵、国际橘硬件强调色与顶栏实时模型/开销遥测条；在扩展中心关闭或开启安全模式即瞬间零残留还原。

<p align="center">
  <img src="docs/assets/sdk-demo-atelier-paper-zh.png" alt="pi desktop SDK 演示 — 暖调纸感工业风皮肤" width="100%" />
</p>

将 [`examples/desktop-extensions/`](examples/desktop-extensions) 中的任意示例目录复制到 `~/.pi/agent/desktop-extensions/` 即可热加载体验，完整 API 见 [docs/desktop-sdk.md](docs/desktop-sdk.md)。

---

## 致敬 Pi

`pi desktop` 是一个独立的非官方社区开源项目，与 Mario Zechner 或 Earendil Works 无官方隶属关系。衷心致敬 [**Pi**](https://github.com/earendil-works/pi)（[pi.dev](https://pi.dev)）带来的克制、透明与高度可扩展的编程代理体验。

[贡献指南](CONTRIBUTING.md) · [安全说明](SECURITY.md) · [第三方声明](THIRD_PARTY_NOTICES.md) · [MIT License](LICENSE) © 2026 Tsering Yuu
