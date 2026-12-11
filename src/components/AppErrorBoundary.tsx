import React from "react";
import { AlertTriangle, Check, Copy, RefreshCw, ShieldAlert } from "lucide-react";
import { backend, isTauriRuntime } from "../lib/tauri";

interface AppErrorBoundaryProps {
  children: React.ReactNode;
  onReset?: () => void;
}

interface AppErrorBoundaryState {
  error: Error | null;
  componentStack: string;
  copied: boolean;
  safeModeBusy: boolean;
}

function isZhLocale(): boolean {
  if (typeof document !== "undefined" && document.documentElement.lang) {
    return document.documentElement.lang.toLowerCase().startsWith("zh");
  }
  if (typeof navigator !== "undefined" && navigator.language) {
    return navigator.language.toLowerCase().startsWith("zh");
  }
  return true;
}

export class AppErrorBoundary extends React.Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = {
    error: null,
    componentStack: "",
    copied: false,
    safeModeBusy: false,
  };

  static getDerivedStateFromError(error: Error): Partial<AppErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    this.setState({
      error,
      componentStack: info.componentStack ?? "",
    });
    if (typeof console !== "undefined") {
      console.error("[pi-desktop] Uncaught UI error:", error, info.componentStack);
    }
  }

  private handleReload = (): void => {
    if (this.props.onReset) {
      this.setState({ error: null, componentStack: "", copied: false });
      this.props.onReset();
      return;
    }
    if (typeof window !== "undefined") {
      window.location.reload();
    }
  };

  private handleCopy = async (): Promise<void> => {
    const { error, componentStack } = this.state;
    const payload = [
      `pi desktop crash report`,
      `Error: ${error?.name ?? "Error"}: ${error?.message ?? "Unknown error"}`,
      error?.stack ? `\nStack:\n${error.stack}` : "",
      componentStack ? `\nComponent Stack:${componentStack}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    try {
      await backend.copyText(payload);
      this.setState({ copied: true });
      setTimeout(() => {
        this.setState({ copied: false });
      }, 2000);
    } catch {
      // Ignore clipboard failures in degraded state
    }
  };

  private handleSafeModeReload = async (): Promise<void> => {
    this.setState({ safeModeBusy: true });
    try {
      if (isTauriRuntime()) {
        await backend.setDesktopExtensionsSafeMode(true);
      }
    } catch {
      // Reload even if safe-mode toggle fails
    } finally {
      this.handleReload();
    }
  };

  render(): React.ReactNode {
    const { error, componentStack, copied, safeModeBusy } = this.state;
    if (!error) {
      return this.props.children;
    }

    const zh = isZhLocale();
    const title = zh ? "界面遇到意外错误" : "Something went wrong in the UI";
    const subtitle = zh
      ? "你的会话文件保存在磁盘上，不会丢失。可以尝试重新加载界面，或启用桌面扩展安全模式后重载。"
      : "Your session files remain safely stored on disk. Reload the interface, or restart with desktop extensions in Safe Mode.";
    const reloadLabel = zh ? "重新加载界面" : "Reload Interface";
    const safeModeLabel = zh ? "启用安全模式并重载" : "Safe Mode & Reload";
    const copyLabel = copied
      ? zh
        ? "已复制错误报告"
        : "Copied Error Report"
      : zh
      ? "复制错误详情"
      : "Copy Error Details";

    return (
      <div
        role="alert"
        className="h-screen w-screen flex items-center justify-center p-6 select-text"
        style={{
          background: "var(--bg-canvas, #121417)",
          color: "var(--text-primary, #e6e8eb)",
        }}
      >
        <div
          className="w-full max-w-[520px] rounded-2xl p-6 space-y-4"
          style={{
            background: "var(--bg-elevated, #181b20)",
            border: "1px solid var(--border-subtle, rgba(255,255,255,0.08))",
            boxShadow: "var(--shadow-modal, 0 24px 64px rgba(0,0,0,0.5))",
          }}
        >
          <div className="flex items-start gap-3">
            <div
              className="p-2 rounded-xl shrink-0"
              style={{
                background: "rgba(224, 108, 117, 0.14)",
                color: "var(--status-err, #e06c75)",
              }}
            >
              <AlertTriangle size={18} />
            </div>
            <div className="min-w-0 space-y-1">
              <h1 className="m-0 text-[15px] font-semibold tracking-tight">
                {title}
              </h1>
              <p
                className="m-0 text-[12.5px] leading-relaxed"
                style={{ color: "var(--text-secondary, #a2aab4)" }}
              >
                {subtitle}
              </p>
            </div>
          </div>

          <pre
            className="m-0 rounded-xl p-3 font-mono text-[11px] leading-relaxed max-h-[180px] overflow-auto whitespace-pre-wrap break-words"
            style={{
              background: "var(--bg-canvas, #121417)",
              border: "1px solid var(--border-subtle, rgba(255,255,255,0.08))",
              color: "var(--status-err, #e06c75)",
            }}
          >
            {`${error.name}: ${error.message}`}
            {componentStack ? `\n${componentStack.trim()}` : ""}
          </pre>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-[12.5px] font-medium border-none cursor-pointer"
              style={{
                background: "var(--accent-solid, #e6e8eb)",
                color: "var(--accent-solid-fg, #121417)",
              }}
            >
              <RefreshCw size={13} />
              <span>{reloadLabel}</span>
            </button>

            <button
              type="button"
              disabled={safeModeBusy}
              onClick={() => void this.handleSafeModeReload()}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-[12.5px] cursor-pointer disabled:opacity-50"
              style={{
                background: "var(--bg-surface, rgba(255,255,255,0.04))",
                color: "var(--text-primary, #e6e8eb)",
                border: "1px solid var(--border-subtle, rgba(255,255,255,0.1))",
              }}
            >
              <ShieldAlert size={13} />
              <span>{safeModeLabel}</span>
            </button>

            <button
              type="button"
              onClick={() => void this.handleCopy()}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-[12.5px] cursor-pointer"
              style={{
                background: "transparent",
                color: "var(--text-secondary, #a2aab4)",
                border: "1px solid var(--border-subtle, rgba(255,255,255,0.1))",
              }}
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
              <span>{copyLabel}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
