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

`pi desktop` 内置故障隔离的扩展宿主（`~/.pi/agent/desktop-extensions/`），开放 **21 个 UI 插槽、样式注入、工作区只读文件 API 与自定义斜杠命令**，支持实时热重载与一键安全模式（`⌘⇧E` / `Ctrl+Shift+E`）。你可以直接让 Pi 在不改动应用源码的前提下定制界面：

```js
export default function activate(api) {
  const { h, icons } = api;

  api.ui.replaceSlot("chat.scrollToBottom", ({ visible, isAgentBusy, onScrollToBottom }) => {
    if (!visible && !isAgentBusy) return null;
    return h(
      "button",
      { onClick: onScrollToBottom, className: "my-center-pill" },
      h(icons.ArrowDown, { size: 14 }),
      isAgentBusy ? "回复中 · 回到底部" : "回到底部"
    );
  });
}
```

详见 [docs/desktop-sdk.md](docs/desktop-sdk.md) 与最小示例 [examples/desktop-extensions/sample-badge](examples/desktop-extensions/sample-badge)。

---

## 致敬 Pi

`pi desktop` 是一个独立的非官方社区开源项目，与 Mario Zechner 或 Earendil Works 无官方隶属关系。衷心致敬 [**Pi**](https://github.com/earendil-works/pi)（[pi.dev](https://pi.dev)）带来的克制、透明与高度可扩展的编程代理体验。

[贡献指南](CONTRIBUTING.md) · [安全说明](SECURITY.md) · [第三方声明](THIRD_PARTY_NOTICES.md) · [MIT License](LICENSE) © 2026 Tsering Yuu
