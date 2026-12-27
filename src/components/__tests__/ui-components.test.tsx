// @vitest-environment happy-dom
import React, { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { Collapsible } from "../ui/Collapsible";
import { BoundedScrollBox } from "../ui/BoundedScrollBox";
import { ModalShell } from "../Modals/ModalShell";
import { ContextMenuHost, openContextMenu } from "../ui/ContextMenu";
import { AppErrorBoundary } from "../AppErrorBoundary";
import { FileDropOverlay } from "../FileDropOverlay";
import { ChatView } from "../ChatView";
import { Composer } from "../Composer";
import { ModelThinkingControl } from "../ModelThinkingControl";
import { SettingsModal } from "../Modals/SettingsModal";
import { AuthModal } from "../Modals/AuthModal";
import { ResumeModal } from "../Modals/SessionModals";
import { ConfirmDialog } from "../Modals/ConfirmDialog";
import { PiInstallOverlay } from "../PiInstallOverlay";
import { MessageItem } from "../MessageItem";
import { Sidebar } from "../Sidebar";
import { ProviderQuotaFooter } from "../sidebar/ProviderQuotaFooter";
import { UserMessageView } from "../message/UserMessageView";
import { backend, type DragDropEvent } from "../../lib/tauri";
import { buildComposerFileAttachment } from "../../lib/file-mentions";
import { emptyComposerHistory } from "../../lib/composer-history";
import { usePiStore } from "../../store/usePiStore";

afterEach(() => {
  cleanup();
});

describe("Core UI & Accessibility components", () => {
  it("lazy-mounts Collapsible content only when opened and reflects data-open state", () => {
    const { rerender, container } = render(
      <Collapsible open={false}>
        <div data-testid="secret-body">Hidden content</div>
      </Collapsible>
    );

    expect(screen.queryByTestId("secret-body")).not.toBeInTheDocument();

    rerender(
      <Collapsible open={true}>
        <div data-testid="secret-body">Hidden content</div>
      </Collapsible>
    );

    expect(screen.getByTestId("secret-body")).toBeInTheDocument();
    expect(container.querySelector(".pi-collapsible")).toBeInTheDocument();
  });

  it("renders BoundedScrollBox with maxHeight constraint and content", () => {
    const { container } = render(
      <BoundedScrollBox maxHeight={240}>
        <p>Long scrollable content</p>
      </BoundedScrollBox>
    );

    expect(screen.getByText("Long scrollable content")).toBeInTheDocument();
    const scroller = container.querySelector<HTMLElement>(".overflow-y-auto");
    expect(scroller).toBeInTheDocument();
    expect(scroller?.style.maxHeight).toBe("240px");
  });

  it("sets dialog a11y roles, closes on Escape, traps Tab focus, and restores prior focus in ModalShell", () => {
    const onClose = vi.fn();

    const Harness: React.FC = () => {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Open Dialog
          </button>
          {open && (
            <ModalShell
              title="Test Settings"
              onClose={() => {
                onClose();
                setOpen(false);
              }}
            >
              <button type="button">First Inside</button>
              <button type="button">Last Inside</button>
            </ModalShell>
          )}
        </div>
      );
    };

    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "Open Dialog" });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAccessibleName("Test Settings");

    // Focus wraps cleanly from last element back to first element on Tab
    const lastBtn = screen.getByRole("button", { name: "Last Inside" });
    lastBtn.focus();
    fireEvent.keyDown(window, { key: "Tab" });
    const closeBtn = dialog.querySelector("button");
    expect(document.activeElement).toBe(closeBtn);

    // Shift+Tab from first element wraps cleanly to last element
    fireEvent.keyDown(window, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(lastBtn);

    // Escape closes modal and restores focus to trigger button
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);
  });

  it("supports keyboard ArrowDown / ArrowUp / Enter / Escape navigation in ContextMenuHost", () => {
    const firstAction = vi.fn();
    const secondAction = vi.fn();

    render(<ContextMenuHost />);

    act(() => {
      openContextMenu({
        x: 40,
        y: 40,
        header: "https://pi.dev",
        items: [
          { id: "first", label: "Open Link", onSelect: firstAction },
          {
            id: "disabled",
            label: "Disabled",
            disabled: true,
            onSelect: vi.fn(),
          },
          { id: "second", label: "Copy Link", onSelect: secondAction },
        ],
      });
    });

    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(screen.getByText("https://pi.dev")).toBeInTheDocument();

    // ArrowDown skips disabled item: index 0 -> index 2
    fireEvent.keyDown(document, { key: "ArrowDown" });
    fireEvent.keyDown(document, { key: "ArrowDown" });
    const secondItem = screen.getByRole("menuitem", { name: "Copy Link" });
    expect(secondItem).toHaveAttribute("data-focused", "true");

    // Enter invokes focused action and closes menu
    fireEvent.keyDown(document, { key: "Enter" });
    expect(secondAction).toHaveBeenCalledTimes(1);
    expect(firstAction).not.toHaveBeenCalled();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("catches render crashes in AppErrorBoundary and recovers cleanly on reset", () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    let shouldThrow = true;
    const FlakyChild: React.FC = () => {
      if (shouldThrow) {
        throw new Error("Simulated UI failure");
      }
      return <div>Recovered cleanly</div>;
    };

    const onReset = vi.fn(() => {
      shouldThrow = false;
    });

    render(
      <AppErrorBoundary onReset={onReset}>
        <FlakyChild />
      </AppErrorBoundary>
    );

    const alert = screen.getByRole("alert");
    expect(alert).toBeInTheDocument();
    expect(alert.textContent).toContain("Simulated UI failure");

    const reloadBtn = alert.querySelector("button")!;
    fireEvent.click(reloadBtn);

    expect(onReset).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Recovered cleanly")).toBeInTheDocument();

    consoleSpy.mockRestore();
  });

  it("shows FileDropOverlay on native OS drag enter, clears on leave, and inserts dropped files into composer", async () => {
    let listener: ((ev: DragDropEvent) => void) | null = null;
    const dragSpy = vi
      .spyOn(backend, "onDragDropEvent")
      .mockImplementation(async (cb) => {
        listener = cb;
        return () => {
          listener = null;
        };
      });
    const readImgSpy = vi
      .spyOn(backend, "readImageFile")
      .mockResolvedValue({
        name: "mockup.png",
        mimeType: "image/png",
        data: "iVBORw0KGgo=",
      });

    usePiStore.setState({
      cwd: "/work/demo",
      composerText: "Please check",
      composerAttachments: [],
      composerFiles: [],
      composerHistory: emptyComposerHistory(),
      toasts: [],
    });

    render(<FileDropOverlay />);
    expect(screen.queryByTestId("file-drop-overlay")).not.toBeInTheDocument();

    await act(async () => {
      await Promise.resolve();
    });
    expect(listener).not.toBeNull();

    act(() => {
      listener?.({
        type: "enter",
        paths: ["/work/demo/src/App.tsx", "/tmp/mockup.png"],
        position: { x: 100, y: 100 } as never,
      });
    });

    expect(screen.getByTestId("file-drop-overlay")).toBeInTheDocument();
    expect(screen.getByText("App.tsx")).toBeInTheDocument();
    expect(screen.getByText("mockup.png")).toBeInTheDocument();

    act(() => {
      listener?.({ type: "leave" });
    });
    expect(screen.queryByTestId("file-drop-overlay")).not.toBeInTheDocument();

    await act(async () => {
      listener?.({
        type: "drop",
        paths: ["/work/demo/src/App.tsx", "/tmp/mockup.png"],
        position: { x: 100, y: 100 } as never,
      });
      await Promise.resolve();
    });

    const state = usePiStore.getState();
    expect(state.composerText).toBe("Please check");
    expect(state.composerFiles).toHaveLength(1);
    expect(state.composerFiles[0].displayPath).toBe("src/App.tsx");
    expect(state.composerFiles[0].name).toBe("App.tsx");
    expect(state.composerAttachments).toHaveLength(1);
    expect(state.composerAttachments[0].name).toBe("mockup.png");
    expect(state.composerAttachments[0].path).toBe("/tmp/mockup.png");

    readImgSpy.mockRestore();
    dragSpy.mockRestore();
  });

  it("supports Composer special file/image blocks, atomic whole-block deletion, and Cmd+Z undo/redo", () => {
    const fileAtt = buildComposerFileAttachment("/work/demo/src/App.tsx", {
      cwd: "/work/demo",
    });

    usePiStore.setState({
      cwd: "/work/demo",
      composerText: "",
      composerAttachments: [
        {
          id: "img-1",
          name: "design.png",
          mimeType: "image/png",
          data: "iVBORw0KGgo=",
          path: "/tmp/design.png",
        },
      ],
      composerFiles: [fileAtt],
      composerHistory: emptyComposerHistory(),
      sessionState: null,
      liveBash: null,
      messages: [],
      promptHistory: [],
      steeringQueue: [],
      followUpQueue: [],
      extensionWidgets: {},
      dynamicCommands: [],
      keybindings: {},
    });

    const { container } = render(<Composer />);
    const textarea = container.querySelector<HTMLTextAreaElement>(
      ".pi-composer-textarea"
    )!;
    expect(textarea).toBeInTheDocument();

    // Special Image & File blocks render inside the Composer block strip
    expect(
      container.querySelector('[data-attachment-block="image"]')
    ).toBeInTheDocument();
    expect(
      container.querySelector('[data-attachment-block="file"]')
    ).toBeInTheDocument();
    expect(screen.getByText("App.tsx")).toBeInTheDocument();
    expect(screen.getByText("design.png")).toBeInTheDocument();

    // Atomic Backspace at offset 0 deletes the last File Block in one keypress
    textarea.setSelectionRange(0, 0);
    fireEvent.keyDown(textarea, { key: "Backspace" });
    expect(usePiStore.getState().composerFiles).toHaveLength(0);
    expect(usePiStore.getState().composerAttachments).toHaveLength(1);

    // Second Backspace at offset 0 deletes the Image Block in one keypress
    fireEvent.keyDown(textarea, { key: "Backspace" });
    expect(usePiStore.getState().composerAttachments).toHaveLength(0);

    // Cmd+Z restores Image Block, second Cmd+Z restores File Block
    fireEvent.keyDown(textarea, { key: "z", metaKey: true });
    expect(usePiStore.getState().composerAttachments).toHaveLength(1);
    fireEvent.keyDown(textarea, { key: "z", metaKey: true });
    expect(usePiStore.getState().composerFiles).toHaveLength(1);

    // Cmd+Shift+Z redoes deletion
    fireEvent.keyDown(textarea, { key: "z", metaKey: true, shiftKey: true });
    expect(usePiStore.getState().composerFiles).toHaveLength(0);

    // Inline `@file` mention in textarea is deleted atomically in one Backspace and restored via Cmd+Z
    act(() => {
      usePiStore.getState().setComposerText("Review @src/main.ts ", {
        coalesce: false,
      });
    });
    expect(screen.getByText("main.ts")).toBeInTheDocument();
    textarea.setSelectionRange(20, 20);
    fireEvent.keyDown(textarea, { key: "Backspace" });
    expect(usePiStore.getState().composerText).toBe("Review");

    // Undo via macOS menu custom event restores `@src/main.ts ` whole
    act(() => {
      window.dispatchEvent(new CustomEvent("pi-desktop:composer-undo"));
    });
    expect(usePiStore.getState().composerText).toBe("Review @src/main.ts ");
  });

  it("renders special image blocks, leading file blocks, and inline file blocks in sent UserMessageView", () => {
    const { container } = render(
      <UserMessageView
        userMsg={{
          role: "user",
          timestamp: Date.now(),
          content: [
            {
              type: "image",
              mimeType: "image/png",
              data: "iVBORw0KGgo=",
            },
            {
              type: "text",
              text: '@src/App.tsx @"docs/design spec.md"\n\nPlease compare @src/main.ts with `@ignored.ts`',
            },
          ],
        }}
      />
    );

    // Framed image attachment block
    const imgBlock = container.querySelector(
      '[data-attachment-block="image"][data-attachment-variant="message"]'
    );
    expect(imgBlock).toBeInTheDocument();

    // Leading file attachment blocks extracted above body
    const fileBlocks = container.querySelectorAll(
      '[data-attachment-block="file"][data-attachment-variant="message"]'
    );
    expect(fileBlocks).toHaveLength(2);
    expect(screen.getByText("App.tsx")).toBeInTheDocument();
    expect(screen.getByText("design spec.md")).toBeInTheDocument();

    // Inline `@src/main.ts` renders as special inline file block, while `@ignored.ts` in code stays plain code
    const inlineChips = container.querySelectorAll(".pi-inline-file-block");
    expect(inlineChips).toHaveLength(1);
    expect(inlineChips[0]).toHaveAttribute("data-file-link", "src/main.ts");
    expect(inlineChips[0].textContent).toContain("main.ts");
  });

  it("auto-refreshes models on ModelThinkingControl open, exposes force-refresh button, and handles Pi 1.10.0 thinking levels", () => {
    const refreshMock = vi.fn().mockResolvedValue([]);
    const origRefresh = usePiStore.getState().refreshAvailableModels;

    usePiStore.setState({
      availableModels: [
        {
          id: "gpt-6.3-astra",
          name: "GPT-6.3 Astra",
          api: "openai-codex-responses",
          provider: "openai-codex",
          reasoning: true,
          input: ["text", "image"],
          contextWindow: 272_000,
          maxTokens: 128_000,
        },
        {
          id: "qwen3.8-local",
          name: "Qwen3.8",
          api: "openai-completions",
          provider: "llama.cpp",
          reasoning: false,
          input: ["text"],
          contextWindow: 131_072,
          maxTokens: 32_768,
        },
      ],
      modelsRefreshing: false,
      // Pi 1.10.0 llama.cpp template levels even when model.reasoning is false
      availableThinkingLevels: ["low", "medium", "xhigh"],
      sessionState: {
        model: {
          id: "qwen3.8-local",
          name: "Qwen3.8",
          api: "openai-completions",
          provider: "llama.cpp",
          reasoning: false,
          input: ["text"],
          contextWindow: 131_072,
          maxTokens: 32_768,
        },
        thinkingLevel: "medium",
        isStreaming: false,
        isCompacting: false,
        steeringMode: "one-at-a-time",
        followUpMode: "one-at-a-time",
        sessionId: "sess-1",
        autoCompactionEnabled: true,
        messageCount: 0,
        pendingMessageCount: 0,
      },
      refreshAvailableModels: refreshMock,
    });

    try {
      render(<ModelThinkingControl />);
      expect(refreshMock).not.toHaveBeenCalled();

      // Ambient underglow uses pure radial-gradient (never CSS filter: blur(), which triggers WKWebView Metal tile glitches)
      const glow = screen.getByTestId("thinking-ambient-glow");
      expect(glow.style.filter).toBe("");
      expect(glow.style.background).toContain("radial-gradient");

      // Opening model selector automatically triggers silent background refresh
      fireEvent.click(screen.getByRole("button", { name: /Qwen3\.8/i }));
      expect(refreshMock).toHaveBeenCalledTimes(1);
      expect(refreshMock).toHaveBeenCalledWith({ force: false, silent: true });

      // GPT-6.3 Astra is visible in the list and template thinking levels are enabled even with reasoning=false
      expect(screen.getByText("GPT-6.3 Astra")).toBeInTheDocument();
      expect(screen.getByTestId("refresh-models-btn")).toBeInTheDocument();

      // Clicking "Refresh models" triggers a forced live network refresh
      fireEvent.click(screen.getByTestId("refresh-models-btn"));
      expect(refreshMock).toHaveBeenCalledTimes(2);
      expect(refreshMock).toHaveBeenLastCalledWith({
        force: true,
        silent: false,
      });
    } finally {
      usePiStore.setState({ refreshAvailableModels: origRefresh });
    }
  });

  it("re-checks stale Pi CLI version on SettingsModal open and avoids false up-to-date badge on check error", () => {
    const checkPiMock = vi.fn().mockResolvedValue(null);
    const origCheckPi = usePiStore.getState().checkPiUpdate;

    usePiStore.setState({
      locale: "zh-CN",
      installation: {
        binaryPath: "/usr/local/bin/pi",
        version: "1.10.0",
        compatVersion: "1.10.0",
        isExactCompat: true,
        packageDir: null,
        nodePath: null,
        agentDir: "/tmp/.pi/agent",
      },
      piUpdateStatus: {
        currentVersion: "1.10.0",
        compatVersion: "1.10.0",
        latestVersion: null,
        releaseNote: null,
        hasUpdate: false,
        isOlderThanCompat: false,
        isExactCompat: true,
        binaryPath: "/usr/local/bin/pi",
        checkError: "Network timeout",
      },
      piUpdateChecking: false,
      piUpdateLastCheckedAt: 0,
      piUpgrading: false,
      piUpgradeLogs: [],
      piUpgradeResult: null,
      piUpgradeNeedsReload: false,
      desktopUpdateStatus: null,
      desktopUpdateChecking: false,
      settings: {
        user: {},
        project: {},
        userPath: "/tmp/settings.json",
        projectPath: null,
      },
      checkPiUpdate: checkPiMock,
    });

    try {
      render(<SettingsModal onClose={() => {}} />);

      // Stale / failed update status automatically triggers a fresh silent check on open
      expect(checkPiMock).toHaveBeenCalledWith({ silent: true });

      // Must NOT falsely display "已是最新" when checkError is present
      expect(screen.queryByText("已是最新")).not.toBeInTheDocument();
      expect(screen.getByText("检查失败")).toBeInTheDocument();
    } finally {
      usePiStore.setState({ checkPiUpdate: origCheckPi });
    }
  });

  it("renders PiInstallOverlay during auto-install and exposes retry / recheck recovery on failure", () => {
    const installMock = vi.fn().mockResolvedValue(undefined);
    const recheckMock = vi.fn().mockResolvedValue(undefined);
    const origInstall = usePiStore.getState().installPiCli;
    const origRecheck = usePiStore.getState().recheckPiCli;

    try {
      // Hidden when Pi CLI is already present
      usePiStore.setState({
        locale: "zh-CN",
        piMissing: false,
        piInstalling: false,
        piInstallLogs: [],
        piInstallError: null,
        installPiCli: installMock,
        recheckPiCli: recheckMock,
      });

      const { rerender } = render(<PiInstallOverlay />);
      expect(screen.queryByTestId("pi-install-overlay")).not.toBeInTheDocument();

      // Shows live streaming logs while auto-installing
      act(() => {
        usePiStore.setState({
          piMissing: true,
          piInstalling: true,
          piInstallLogs: [
            { stream: "system", line: "$ curl -fsSL https://pi.dev/install.sh | sh" },
            { stream: "stdout", line: "Installing Pi CLI v1.10.0..." },
          ],
          piInstallError: null,
        });
      });
      rerender(<PiInstallOverlay />);

      expect(screen.getByTestId("pi-install-overlay")).toBeInTheDocument();
      expect(screen.getByText("正在自动安装 Pi CLI")).toBeInTheDocument();
      expect(screen.getByText("Installing Pi CLI v1.10.0...")).toBeInTheDocument();

      // Shows recovery actions when installation fails
      act(() => {
        usePiStore.setState({
          piMissing: true,
          piInstalling: false,
          piInstallError: "Network timeout",
        });
      });
      rerender(<PiInstallOverlay />);

      expect(screen.getByText("自动安装 Pi CLI 失败")).toBeInTheDocument();
      expect(screen.getByText("Network timeout")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "重试安装" }));
      expect(installMock).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole("button", { name: "重新检测" }));
      expect(recheckMock).toHaveBeenCalledTimes(1);
    } finally {
      usePiStore.setState({
        piMissing: false,
        piInstalling: false,
        piInstallLogs: [],
        piInstallError: null,
        installPiCli: origInstall,
        recheckPiCli: origRecheck,
      });
    }
  });

  it("renders compactionSummary as a single collapsed Context Compacted row that expands summary on click", () => {
    usePiStore.setState({ locale: "zh-CN" });

    render(
      <MessageItem
        message={{
          role: "compactionSummary",
          summary: "## 关键上下文\n保留了架构设计与最新变更。",
          tokensBefore: 258514,
          timestamp: Date.now(),
        }}
        toolResultMap={new Map()}
        activeTools={{}}
        toolsExpanded={false}
        nowTick={Date.now()}
      />
    );

    const toggleBtn = screen.getByRole("button", { name: "上下文已压缩" });
    expect(toggleBtn).toBeInTheDocument();
    expect(toggleBtn).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("保留了架构设计与最新变更。")).not.toBeInTheDocument();

    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("保留了架构设计与最新变更。")).toBeInTheDocument();
    expect(screen.getByText(/压缩前约/)).toBeInTheDocument();

    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute("aria-expanded", "false");
  });

  it("switches Composer stop button to send when typing during a running task and reveals Steer/Queue/Stop menu on hover", () => {
    const submitMock = vi.fn().mockResolvedValue(undefined);
    const abortMock = vi.fn().mockResolvedValue(undefined);
    const origSubmit = usePiStore.getState().submitInput;
    const origAbort = usePiStore.getState().abortActive;

    try {
      usePiStore.setState({
        locale: "zh-CN",
        cwd: "/work/demo",
        composerText: "",
        composerAttachments: [],
        composerFiles: [],
        composerHistory: emptyComposerHistory(),
        sessionState: {
          sessionId: "s-busy",
          sessionFile: "/tmp/s-busy.jsonl",
          model: undefined,
          thinkingLevel: "off",
          isStreaming: true,
          isCompacting: false,
          steeringMode: "one-at-a-time",
          followUpMode: "one-at-a-time",
          autoCompactionEnabled: true,
          messageCount: 2,
          pendingMessageCount: 0,
        },
        streamingAssistant: null,
        activeTools: {},
        liveBash: null,
        messages: [],
        promptHistory: [],
        steeringQueue: [],
        followUpQueue: [],
        extensionWidgets: {},
        dynamicCommands: [],
        keybindings: {},
        submitInput: submitMock,
        abortActive: abortMock,
      });

      const { container } = render(<Composer />);

      // 1. Busy + empty input -> shows single Stop button, no separate Send button
      expect(screen.getByRole("button", { name: "暂停当前任务 (Esc)" })).toBeInTheDocument();
      expect(screen.queryByTestId("busy-send-menu")).not.toBeInTheDocument();

      // 2. Type content while task is running -> Stop button switches to single Send button (no duplicate Stop button)
      act(() => {
        usePiStore.getState().setComposerText("优先保留异常中断消息", { coalesce: false });
      });
      expect(screen.queryByRole("button", { name: "暂停当前任务 (Esc)" })).not.toBeInTheDocument();
      const sendBtn = screen.getByRole("button", { name: "引导" });
      expect(sendBtn).toBeInTheDocument();
      expect(sendBtn).not.toBeDisabled();
      expect(container.querySelectorAll(".pi-circle-btn")).toHaveLength(2); // `+` and single action button

      // 3. Hovering reveals「引导、队列、暂停当前任务」menu
      fireEvent.mouseEnter(sendBtn.parentElement!);
      const menu = screen.getByTestId("busy-send-menu");
      expect(menu).toBeInTheDocument();
      expect(screen.getByRole("menuitem", { name: /引导/ })).toBeInTheDocument();
      expect(screen.getByRole("menuitem", { name: /队列/ })).toBeInTheDocument();
      expect(screen.getByRole("menuitem", { name: /暂停当前任务/ })).toBeInTheDocument();

      // Click 引导 -> steer submit
      fireEvent.click(screen.getByRole("menuitem", { name: /引导/ }));
      expect(submitMock).toHaveBeenCalledWith(undefined, "default");
      expect(screen.queryByTestId("busy-send-menu")).not.toBeInTheDocument();

      // Hover again & click 队列 -> followUp submit
      fireEvent.mouseEnter(sendBtn.parentElement!);
      fireEvent.click(screen.getByRole("menuitem", { name: /队列/ }));
      expect(submitMock).toHaveBeenCalledWith(undefined, "followUp");

      // Hover again & click 暂停当前任务 -> abortActive
      fireEvent.mouseEnter(sendBtn.parentElement!);
      fireEvent.click(screen.getByRole("menuitem", { name: /暂停当前任务/ }));
      expect(abortMock).toHaveBeenCalledTimes(1);
    } finally {
      usePiStore.setState({
        composerText: "",
        sessionState: null,
        submitInput: origSubmit,
        abortActive: origAbort,
      });
    }
  });

  it("Sidebar auto-groups by workspace sorted by updatedAt desc, omits filter bar, and opens item dropdown on the right", () => {
    const prevState = usePiStore.getState();
    const sessions = [
      {
        id: "sess-ws-a-old",
        path: "/tmp/pi-sessions/sess-ws-a-old.jsonl",
        cwd: "/tmp/alpha",
        name: "Alpha older",
        firstMessage: "Alpha older",
        lastAssistantMessage: "",
        createdAt: "2026-12-16T00:00:00.000Z",
        updatedAt: 1000,
        parentSession: null,
        lastModel: null,
        messageCount: 2,
      },
      {
        id: "sess-ws-b-new",
        path: "/tmp/pi-sessions/sess-ws-b-new.jsonl",
        cwd: "/tmp/beta",
        name: "Beta newest",
        firstMessage: "Beta newest",
        lastAssistantMessage: "",
        createdAt: "2026-12-16T02:00:00.000Z",
        updatedAt: 5000,
        parentSession: null,
        lastModel: null,
        messageCount: 2,
      },
      {
        id: "sess-ws-a-new",
        path: "/tmp/pi-sessions/sess-ws-a-new.jsonl",
        cwd: "/tmp/alpha",
        name: "Alpha newer",
        firstMessage: "Alpha newer",
        lastAssistantMessage: "",
        createdAt: "2026-12-16T01:00:00.000Z",
        updatedAt: 3000,
        parentSession: null,
        lastModel: null,
        messageCount: 2,
      },
    ];

    const origInnerW = window.innerWidth;
    const origInnerH = window.innerHeight;
    Object.defineProperty(window, "innerWidth", { value: 1200, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 800, configurable: true });

    try {
      usePiStore.setState({
        sidebarOpen: true,
        locale: "zh-CN",
        sessions,
        cwd: "/tmp/alpha",
        sessionState: null,
      });

      const { container } = render(<Sidebar />);
      const aside = container.querySelector<HTMLElement>('aside[data-pi-region="sidebar"]');
      const rows = Array.from(container.querySelectorAll<HTMLElement>(".pi-session-item"));
      expect(aside).toBeTruthy();
      expect(rows).toHaveLength(3);

      // Top-left logo/sublogo AND old "会话 / 全部工作区" bar are removed
      expect(screen.queryByLabelText("pi desktop")).not.toBeInTheDocument();
      expect(screen.queryByText("全部工作区")).not.toBeInTheDocument();
      expect(screen.queryByText("会话")).not.toBeInTheDocument();

      // New Session button sits right beside the search input
      const searchRow = screen.getByTestId("sidebar-search-row");
      expect(searchRow.querySelector('input[type="text"]')).toBeTruthy();
      expect(
        searchRow.querySelector(
          'button[aria-label*="新会话"], button[aria-label*="New session"]'
        )
      ).toBeTruthy();

      // Workspace groups ordered by newest updatedAt desc: beta (5000) -> alpha (3000)
      const groupEls = Array.from(
        container.querySelectorAll<HTMLElement>("[data-workspace-group]")
      );
      expect(groupEls.map((el) => el.dataset.workspaceGroup)).toEqual([
        "/tmp/beta",
        "/tmp/alpha",
      ]);

      // Sessions inside each workspace ordered by updatedAt desc
      expect(rows.map((r) => r.textContent)).toEqual([
        "Beta newest",
        "Alpha newer",
        "Alpha older",
      ]);

      // Clicking `⋯` opens right-side action dropdown with Rename & Move to Trash (no legacy Pin/Group/Archive)
      vi.spyOn(aside!, "getBoundingClientRect").mockReturnValue({
        left: 0,
        right: 240,
        top: 0,
        bottom: 800,
        width: 240,
        height: 800,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });
      vi.spyOn(rows[0], "getBoundingClientRect").mockReturnValue({
        left: 8,
        right: 232,
        top: 180,
        bottom: 212,
        width: 224,
        height: 32,
        x: 8,
        y: 180,
        toJSON: () => ({}),
      });

      const triggers = screen.getAllByRole("button", { name: /更多操作|More actions/i });
      fireEvent.click(triggers[0]);

      const menu = screen.getByRole("menu");
      expect(menu.style.left).toBe("246px");
      expect(menu.style.top).toBe("180px");
      expect(screen.getByRole("menuitem", { name: "重命名" })).toBeInTheDocument();
      expect(screen.getByRole("menuitem", { name: "移至废纸篓" })).toBeInTheDocument();
      expect(screen.queryByRole("menuitem", { name: "分组" })).not.toBeInTheDocument();

      // Bespoke animated workspace folder icon reflects open/closed state on toggle
      const firstFolderIcon = groupEls[0].querySelector<SVGSVGElement>(".pi-folder-icon");
      expect(firstFolderIcon?.dataset.open).toBe("true");
      const firstHeaderBtn = groupEls[0].querySelector<HTMLButtonElement>(".pi-workspace-trigger")!;
      expect(firstHeaderBtn.getAttribute("aria-expanded")).toBe("true");
      fireEvent.click(firstHeaderBtn);
      expect(firstFolderIcon?.dataset.open).toBe("false");
      expect(firstHeaderBtn.getAttribute("aria-expanded")).toBe("false");
      fireEvent.click(firstHeaderBtn);
      expect(firstFolderIcon?.dataset.open).toBe("true");
      expect(firstHeaderBtn.getAttribute("aria-expanded")).toBe("true");
    } finally {
      window.localStorage.removeItem("pi_desktop_collapsed_workspaces_v1");
      Object.defineProperty(window, "innerWidth", { value: origInnerW, configurable: true });
      Object.defineProperty(window, "innerHeight", { value: origInnerH, configurable: true });
      usePiStore.setState({
        sidebarOpen: prevState.sidebarOpen,
        locale: prevState.locale,
        sessions: prevState.sessions,
        cwd: prevState.cwd,
        sessionState: prevState.sessionState,
      });
    }
  });

  it("ChatView renders frameless compacting indicator and hides Responding while compacting", () => {
    const prev = usePiStore.getState();
    try {
      usePiStore.setState({
        locale: "zh-CN",
        messages: [
          {
            role: "user",
            content: [{ type: "text", text: "你好" }],
            timestamp: Date.now(),
          },
        ],
        streamingAssistant: null,
        compactionReason: "manual",
        sessionState: {
          thinkingLevel: "medium",
          isStreaming: true,
          isCompacting: true,
          steeringMode: "one-at-a-time",
          followUpMode: "one-at-a-time",
          sessionId: "sess-compact-ui",
          autoCompactionEnabled: true,
          messageCount: 1,
          pendingMessageCount: 0,
        },
      });

      render(<ChatView />);

      const indicator = screen.getByTestId("compacting-indicator");
      expect(indicator).toHaveTextContent("正在压缩上下文...");
      expect(indicator.style.border).toBe("");
      expect(indicator.style.background).toBe("");
      expect(screen.queryByText("回复中...")).not.toBeInTheDocument();
    } finally {
      usePiStore.setState({
        locale: prev.locale,
        messages: prev.messages,
        streamingAssistant: prev.streamingAssistant,
        compactionReason: prev.compactionReason,
        sessionState: prev.sessionState,
      });
    }
  });

  it("ChatView yields auto-follow immediately on upward wheel or scrollbar scroll during rapid streaming", () => {
    const prev = usePiStore.getState();
    const makeStreamMsg = (text: string) => ({
      role: "assistant" as const,
      content: [{ type: "text" as const, text }],
      api: "openai-responses",
      provider: "openai",
      model: "gpt-6.3-astra",
      usage: {
        input: 100,
        output: 20,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 120,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: "stop" as const,
      timestamp: Date.now(),
    });

    try {
      usePiStore.setState({
        locale: "zh-CN",
        messages: [
          {
            role: "user",
            content: [{ type: "text", text: "输出很长的内容" }],
            timestamp: Date.now() - 1000,
          },
        ],
        streamingAssistant: makeStreamMsg("chunk 1"),
        compactionReason: null,
        sessionState: {
          thinkingLevel: "medium",
          isStreaming: true,
          isCompacting: false,
          steeringMode: "one-at-a-time",
          followUpMode: "one-at-a-time",
          sessionId: "sess-stream-scroll",
          autoCompactionEnabled: true,
          messageCount: 1,
          pendingMessageCount: 0,
        },
      });

      const { container } = render(<ChatView />);
      const scrollEl = container.querySelector<HTMLDivElement>(
        '[data-pi-region="chat-scroll"]'
      )!;
      expect(scrollEl).toBeTruthy();

      let virtualScrollHeight = 1600;
      let virtualScrollTop = 1000;
      Object.defineProperty(scrollEl, "clientHeight", {
        get: () => 600,
        configurable: true,
      });
      Object.defineProperty(scrollEl, "scrollHeight", {
        get: () => virtualScrollHeight,
        configurable: true,
      });
      Object.defineProperty(scrollEl, "scrollTop", {
        get: () => virtualScrollTop,
        set: (v: number) => {
          virtualScrollTop = Math.max(0, Math.min(v, virtualScrollHeight - 600));
        },
        configurable: true,
      });

      // Token 2 arrives while auto-following -> snaps cleanly to bottom (1000 -> 1080)
      virtualScrollHeight = 1680;
      act(() => {
        usePiStore.setState({ streamingAssistant: makeStreamMsg("chunk 1\nchunk 2") });
      });
      expect(virtualScrollTop).toBe(1080);

      // User scrolls UP gently by just 10px (within the old 24px trap & inside old 140ms lockout!)
      fireEvent.wheel(scrollEl, { deltaY: -10 });
      virtualScrollTop = 1070;
      fireEvent.scroll(scrollEl);

      // Rapid subsequent streaming chunks arrive -> must NOT yank scrollTop back to bottom!
      virtualScrollHeight = 1820;
      act(() => {
        usePiStore.setState({ streamingAssistant: makeStreamMsg("chunk 1\nchunk 2\nchunk 3") });
      });
      expect(virtualScrollTop).toBe(1070);

      // User scrolls back down to bottom after >200ms -> resumes auto-follow
      // Also test scrollbar drag up WITHOUT wheel event
      act(() => {
        usePiStore.setState({ scrollToBottomNonce: prev.scrollToBottomNonce + 1 });
      });
      expect(virtualScrollTop).toBe(1220);

      // Simulate dragging scrollbar thumb upward (scroll event only, no wheel) right after snap
      virtualScrollTop = 900;
      fireEvent.scroll(scrollEl);

      virtualScrollHeight = 1950;
      act(() => {
        usePiStore.setState({ streamingAssistant: makeStreamMsg("chunk 1\nchunk 2\nchunk 3\nchunk 4") });
      });
      expect(virtualScrollTop).toBe(900);
    } finally {
      usePiStore.setState({
        locale: prev.locale,
        messages: prev.messages,
        streamingAssistant: prev.streamingAssistant,
        compactionReason: prev.compactionReason,
        sessionState: prev.sessionState,
        scrollToBottomNonce: prev.scrollToBottomNonce,
      });
    }
  });

  it("requires confirmation before deleting a single session or archiving all sessions of a workspace", async () => {
    const prev = usePiStore.getState();
    const deleteSessionMock = vi.fn().mockResolvedValue(undefined);
    const deleteSessionsMock = vi.fn().mockResolvedValue(undefined);

    try {
      usePiStore.setState({
        sidebarOpen: true,
        locale: "zh-CN",
        cwd: "/tmp/alpha",
        sessionState: null,
        deleteSession: deleteSessionMock,
        deleteSessions: deleteSessionsMock,
        sessions: [
          {
            id: "a1",
            path: "/tmp/alpha/1.jsonl",
            cwd: "/tmp/alpha",
            name: "Alpha older",
            createdAt: "2026-12-16T00:00:01.000Z",
            updatedAt: 1000,
            messageCount: 1,
            firstMessage: "Alpha older",
            parentSession: null,
            lastModel: null,
          },
          {
            id: "a2",
            path: "/tmp/alpha/2.jsonl",
            cwd: "/tmp/alpha",
            name: "Alpha newer",
            createdAt: "2026-12-16T00:00:03.000Z",
            updatedAt: 3000,
            messageCount: 2,
            firstMessage: "Alpha newer",
            parentSession: null,
            lastModel: null,
          },
          {
            id: "b1",
            path: "/tmp/beta/1.jsonl",
            cwd: "/tmp/beta",
            name: "Beta newest",
            createdAt: "2026-12-16T00:00:05.000Z",
            updatedAt: 5000,
            messageCount: 3,
            firstMessage: "Beta newest",
            parentSession: null,
            lastModel: null,
          },
        ],
      });

      const { container } = render(<Sidebar />);

      // 1) Single-session delete opens ConfirmDialog instead of deleting immediately
      const triggers = screen.getAllByRole("button", { name: /更多操作|More actions/i });
      fireEvent.click(triggers[0]);
      fireEvent.click(screen.getByRole("menuitem", { name: "移至废纸篓" }));

      expect(deleteSessionMock).not.toHaveBeenCalled();
      const singleDialog = screen.getByRole("alertdialog");
      expect(singleDialog).toHaveTextContent("Beta newest");

      // Cancelling dismisses dialog without deleting
      fireEvent.click(within(singleDialog).getByRole("button", { name: "取消" }));
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(deleteSessionMock).not.toHaveBeenCalled();

      // Re-open and confirm single-session delete
      fireEvent.click(triggers[0]);
      fireEvent.click(screen.getByRole("menuitem", { name: "移至废纸篓" }));
      const singleDialog2 = screen.getByRole("alertdialog");
      fireEvent.click(within(singleDialog2).getByRole("button", { name: "移至废纸篓" }));
      await waitFor(() => {
        expect(deleteSessionMock).toHaveBeenCalledTimes(1);
      });
      expect(deleteSessionMock).toHaveBeenCalledWith("/tmp/beta/1.jsonl");
      await waitFor(() => {
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      });

      // 2) Workspace batch archive button opens ConfirmDialog with exact session count
      const alphaGroup = container.querySelector<HTMLElement>('[data-workspace-group="/tmp/alpha"]')!;
      const archiveBtn = within(alphaGroup).getByRole("button", { name: "归档工作区全部会话" });
      fireEvent.click(archiveBtn);

      expect(deleteSessionsMock).not.toHaveBeenCalled();
      const wsDialog = screen.getByRole("alertdialog");
      expect(wsDialog).toHaveTextContent("alpha");
      expect(wsDialog).toHaveTextContent("2 个会话");

      // Cancel keeps everything intact
      fireEvent.click(within(wsDialog).getByRole("button", { name: "取消" }));
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(deleteSessionsMock).not.toHaveBeenCalled();

      // Confirm archives all sessions of /tmp/alpha in one batch call
      fireEvent.click(archiveBtn);
      const wsDialog2 = screen.getByRole("alertdialog");
      fireEvent.click(within(wsDialog2).getByRole("button", { name: "全部归档" }));
      await waitFor(() => {
        expect(deleteSessionsMock).toHaveBeenCalledTimes(1);
      });
      expect(deleteSessionsMock).toHaveBeenCalledWith(
        ["/tmp/alpha/1.jsonl", "/tmp/alpha/2.jsonl"],
        "alpha"
      );
      await waitFor(() => {
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      });
    } finally {
      window.localStorage.removeItem("pi_desktop_collapsed_workspaces_v1");
      usePiStore.setState({
        sidebarOpen: prev.sidebarOpen,
        locale: prev.locale,
        cwd: prev.cwd,
        sessionState: prev.sessionState,
        sessions: prev.sessions,
        deleteSession: prev.deleteSession,
        deleteSessions: prev.deleteSessions,
      });
    }
  });

  it("ResumeModal requires confirmation for session deletion and Escape only closes the confirm layer", async () => {
    const prev = usePiStore.getState();
    const deleteSessionMock = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    try {
      usePiStore.setState({
        locale: "zh-CN",
        deleteSession: deleteSessionMock,
        sessions: [
          {
            id: "r1",
            path: "/tmp/proj/r1.jsonl",
            cwd: "/tmp/proj",
            name: "Resume Target",
            createdAt: "2026-12-16T00:00:02.000Z",
            updatedAt: 2000,
            messageCount: 4,
            firstMessage: "Resume Target",
            parentSession: null,
            lastModel: null,
          },
        ],
      });

      render(<ResumeModal onClose={onClose} />);
      fireEvent.click(screen.getByRole("button", { name: "移至废纸篓" }));

      expect(deleteSessionMock).not.toHaveBeenCalled();
      expect(screen.getByRole("alertdialog")).toHaveTextContent("Resume Target");

      // Escape dismisses only the confirmation dialog, keeping ResumeModal open
      fireEvent.keyDown(window, { key: "Escape" });
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();

      // Re-open and confirm deletion
      fireEvent.click(screen.getByRole("button", { name: "移至废纸篓" }));
      const dialog = screen.getByRole("alertdialog");
      fireEvent.click(within(dialog).getByRole("button", { name: "移至废纸篓" }));
      await waitFor(() => {
        expect(deleteSessionMock).toHaveBeenCalledWith("/tmp/proj/r1.jsonl");
      });
      await waitFor(() => {
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      });
    } finally {
      usePiStore.setState({
        locale: prev.locale,
        sessions: prev.sessions,
        deleteSession: prev.deleteSession,
      });
    }
  });

  it("collapses Sidebar top macOS traffic-light inset in fullscreen and restores it when windowed", () => {
    const prev = usePiStore.getState();
    const origPlatform = Object.getOwnPropertyDescriptor(window.navigator, "platform");

    try {
      Object.defineProperty(window.navigator, "platform", {
        value: "MacIntel",
        configurable: true,
      });
      usePiStore.setState({
        sidebarOpen: true,
        windowFullscreen: false,
        uiZoom: 1,
        sessions: [],
      });

      render(<Sidebar />);
      const topInset = screen.getByTestId("sidebar-top-inset");
      expect(topInset.style.height).toBe("36px");

      act(() => {
        usePiStore.getState().setWindowFullscreen(true);
      });
      expect(topInset.style.height).toBe("8px");

      act(() => {
        usePiStore.getState().setWindowFullscreen(false);
      });
      expect(topInset.style.height).toBe("36px");
    } finally {
      if (origPlatform) {
        Object.defineProperty(window.navigator, "platform", origPlatform);
      }
      usePiStore.setState({
        sidebarOpen: prev.sidebarOpen,
        windowFullscreen: prev.windowFullscreen,
        uiZoom: prev.uiZoom,
        sessions: prev.sessions,
      });
    }
  });

  it("highlights the loading session immediately in Sidebar and shows loading skeleton in ChatView", () => {
    const prev = usePiStore.getState();
    const targetSession = {
      id: "sess-target",
      path: "/tmp/ws/target.jsonl",
      cwd: "/tmp/ws",
      name: "Target Session",
      createdAt: "2026-12-17T00:00:00.000Z",
      updatedAt: 5000,
      messageCount: 12,
      firstMessage: "Target Session",
      parentSession: null,
      lastModel: null,
    };
    const oldSession = {
      id: "sess-old",
      path: "/tmp/ws/old.jsonl",
      cwd: "/tmp/ws",
      name: "Old Session",
      createdAt: "2026-12-16T00:00:00.000Z",
      updatedAt: 2000,
      messageCount: 4,
      firstMessage: "Old Session",
      parentSession: null,
      lastModel: null,
    };

    try {
      usePiStore.setState({
        locale: "zh-CN",
        sidebarOpen: true,
        cwd: "/tmp/ws",
        sessions: [targetSession, oldSession],
        sessionState: {
          sessionId: "sess-old",
          sessionFile: "/tmp/ws/old.jsonl",
          sessionName: "Old Session",
          isStreaming: false,
          isCompacting: false,
          autoCompactionEnabled: true,
          steeringMode: "one-at-a-time",
          followUpMode: "one-at-a-time",
          thinkingLevel: "medium",
          messageCount: 4,
          pendingMessageCount: 0,
        },
        loadingSession: targetSession,
        messages: [],
        streamingAssistant: null,
        liveBash: null,
        compactionReason: null,
      });

      const { container } = render(
        <div>
          <Sidebar />
          <ChatView />
        </div>
      );

      // Sidebar immediately marks Target Session active (not Old Session)
      const activeItems = container.querySelectorAll('.pi-session-item[data-active="true"]');
      expect(activeItems).toHaveLength(1);
      expect(activeItems[0]).toHaveTextContent("Target Session");

      // ChatView shows the session loading skeleton instead of empty workspace view
      const loadingStage = screen.getByTestId("chat-session-loading");
      expect(loadingStage).toBeInTheDocument();
      expect(loadingStage).toHaveTextContent("正在加载会话...");
    } finally {
      usePiStore.setState({
        locale: prev.locale,
        sidebarOpen: prev.sidebarOpen,
        cwd: prev.cwd,
        sessions: prev.sessions,
        sessionState: prev.sessionState,
        loadingSession: prev.loadingSession,
        messages: prev.messages,
        streamingAssistant: prev.streamingAssistant,
        liveBash: prev.liveBash,
        compactionReason: prev.compactionReason,
      });
    }
  });

  it("toggling thinkingVisible while streaming uses lightweight plain-text thinking body without freezing", () => {
    const prev = usePiStore.getState();
    const hugeThinking = "正在分析配置与链路细节...\n".repeat(1200);

    try {
      usePiStore.setState({
        locale: "zh-CN",
        thinkingVisible: false,
        loadingSession: null,
        messages: [
          {
            role: "user",
            content: [{ type: "text", text: "排查问题" }],
            timestamp: 1000,
          },
        ],
        streamingAssistant: {
          role: "assistant",
          content: [{ type: "thinking", thinking: hugeThinking }],
          stopReason: "pending",
          timestamp: 1001,
        },
        sessionState: {
          sessionId: "sess-stream-think",
          sessionFile: "/tmp/stream.jsonl",
          isStreaming: true,
          isCompacting: false,
          autoCompactionEnabled: true,
          steeringMode: "one-at-a-time",
          followUpMode: "one-at-a-time",
          thinkingLevel: "high",
          messageCount: 1,
          pendingMessageCount: 0,
        },
      });

      render(<ChatView />);
      expect(screen.queryByTestId("thinking-plain-body")).not.toBeInTheDocument();

      // Toggle `hideThinkingBlock` off -> `thinkingVisible: true` mid-stream
      act(() => {
        usePiStore.setState({ thinkingVisible: true });
      });

      const plainBody = screen.getByTestId("thinking-plain-body");
      expect(plainBody).toBeInTheDocument();
      expect(plainBody.textContent?.length).toBeGreaterThan(10000);
    } finally {
      usePiStore.setState({
        locale: prev.locale,
        thinkingVisible: prev.thinkingVisible,
        loadingSession: prev.loadingSession,
        messages: prev.messages,
        streamingAssistant: prev.streamingAssistant,
        sessionState: prev.sessionState,
      });
    }
  });

  it("renders friendly app quit confirmation with running-session caution and invokes confirm callback", async () => {
    const onCancel = vi.fn();
    const onConfirm = vi.fn().mockResolvedValue(undefined);

    render(
      <ConfirmDialog
        title="退出 pi desktop"
        description="确定要关闭 pi desktop 吗？会话记录与未发送草稿会自动保存，下次打开时将自动恢复上次会话。"
        warning="当前仍有 1 个会话正在运行，退出后这些任务将被中止。"
        cancelLabel="继续使用"
        confirmLabel="退出应用"
        danger
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
    );

    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveTextContent("退出 pi desktop");
    expect(dialog).toHaveTextContent("下次打开时将自动恢复上次会话");
    expect(dialog).toHaveTextContent("当前仍有 1 个会话正在运行");

    // Cancel keeps app running
    fireEvent.click(within(dialog).getByRole("button", { name: "继续使用" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();

    // Confirm triggers exit
    fireEvent.click(within(dialog).getByRole("button", { name: "退出应用" }));
    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledTimes(1);
    });
  });

  it("shows extensions button badge only when extensions have errors", () => {
    const { rerender } = render(
      <ProviderQuotaFooter
        providers={[]}
        providersLoading={false}
        errorExtCount={0}
        onRefreshProviders={vi.fn()}
        onOpenModal={vi.fn()}
      />
    );

    const extBtn = screen.getByRole("button", { name: /扩展|Extensions/i });
    expect(extBtn.querySelector("span")).toBeNull();

    rerender(
      <ProviderQuotaFooter
        providers={[]}
        providersLoading={false}
        errorExtCount={1}
        onRefreshProviders={vi.fn()}
        onOpenModal={vi.fn()}
      />
    );

    const badge = extBtn.querySelector("span");
    expect(badge).not.toBeNull();
    expect(badge?.style.background).toBe("var(--status-warn)");
  });

  it("renders Pi 1.11.0 plain-path file blocks in UserMessageView and exposes markdown.showLinkUrls in SettingsModal", () => {
    const updateMock = vi.fn().mockResolvedValue(undefined);
    const prevUpdate = usePiStore.getState().updateSettings;
    const prevCheckPi = usePiStore.getState().checkPiUpdate;

    // 1. UserMessageView renders Pi 1.11.0 plain-path leading & inline files cleanly
    const { container, unmount } = render(
      <UserMessageView
        userMsg={{
          role: "user",
          timestamp: Date.now(),
          content: [
            {
              type: "text",
              text: 'src/App.tsx "docs/会议\u3000メモ.md"\n\nPlease inspect src/main.ts',
            },
          ],
        }}
      />
    );
    const fileBlocks = container.querySelectorAll(
      '[data-attachment-block="file"][data-attachment-variant="message"]'
    );
    expect(fileBlocks).toHaveLength(2);
    expect(screen.getByText("App.tsx")).toBeInTheDocument();
    expect(
      screen.getByText("会议\u3000メモ.md", { normalizer: (s) => s })
    ).toBeInTheDocument();
    const inlineChips = container.querySelectorAll(".pi-inline-file-block");
    expect(inlineChips).toHaveLength(1);
    expect(inlineChips[0]).toHaveAttribute("data-file-link", "src/main.ts");
    unmount();

    // 1b. Ordinary prompts with slashes (`刷/`, `/cdn`, `刷新/cdn`) stay plain text, never folder blocks
    const proseView = render(
      <UserMessageView
        userMsg={{
          role: "user",
          timestamp: Date.now(),
          content: [{ type: "text", text: "刷/" }],
        }}
      />
    );
    expect(
      proseView.container.querySelector('[data-attachment-block="file"]')
    ).toBeNull();
    expect(
      proseView.container.querySelector(".pi-inline-file-block")
    ).toBeNull();
    expect(proseView.container.textContent).toContain("刷/");
    proseView.unmount();

    // 2. SettingsModal wires Pi 1.11.0 `markdown.showLinkUrls` switch cleanly
    usePiStore.setState({
      locale: "zh-CN",
      settings: {
        user: { markdown: { showLinkUrls: false } },
        project: {},
        userPath: "/tmp/settings.json",
        projectPath: null,
      },
      piUpdateLastCheckedAt: Date.now(),
      piUpdateStatus: {
        currentVersion: "1.12.0",
        compatVersion: "1.12.0",
        latestVersion: "1.12.0",
        releaseNote: null,
        hasUpdate: false,
        isOlderThanCompat: false,
        isExactCompat: true,
        binaryPath: "/usr/local/bin/pi",
        checkError: null,
      },
      updateSettings: updateMock,
      checkPiUpdate: vi.fn().mockResolvedValue(null),
    });

    try {
      render(<SettingsModal onClose={() => {}} />);
      const row = screen.getByText("显示链接目标地址").parentElement?.parentElement;
      const toggle = row?.querySelector<HTMLButtonElement>('button[role="switch"]');
      expect(toggle).toBeTruthy();
      expect(toggle).toHaveAttribute("aria-checked", "false");
      fireEvent.click(toggle!);
      expect(updateMock).toHaveBeenCalledWith("user", {
        markdown: { showLinkUrls: true },
      });
    } finally {
      usePiStore.setState({
        updateSettings: prevUpdate,
        checkPiUpdate: prevCheckPi,
      });
    }
  });

  it("prefers trusted verificationUriComplete for Pi 1.12.0 OAuth device_code events", async () => {
    let oauthListener: ((raw: string) => void) | undefined;
    const onOAuthSpy = vi
      .spyOn(backend, "onOAuthEvent")
      .mockImplementation(async (cb) => {
        oauthListener = cb;
        return () => {};
      });
    const loadCustomSpy = vi
      .spyOn(backend, "loadCustomProviders")
      .mockResolvedValue([]);
    const cancelSpy = vi
      .spyOn(backend, "cancelOAuthLogin")
      .mockResolvedValue(undefined);
    const copySpy = vi.spyOn(backend, "copyText").mockResolvedValue(undefined);
    const openSpy = vi
      .spyOn(backend, "openExternalUrl")
      .mockResolvedValue(undefined);

    try {
      render(
        <AuthModal initialProvider="radius" mode="login" onClose={() => {}} />
      );
      await waitFor(() => expect(oauthListener).toBeDefined());

      act(() => {
        oauthListener!(
          JSON.stringify({
            type: "device_code",
            verificationUri: "https://radius.example/device",
            verificationUriComplete:
              "https://radius.example/device?user_code=ABCD-EFGH",
            userCode: "ABCD-EFGH",
          })
        );
      });

      expect(copySpy).toHaveBeenCalledWith("ABCD-EFGH");
      expect(openSpy).toHaveBeenCalledWith(
        "https://radius.example/device?user_code=ABCD-EFGH"
      );

      act(() => {
        oauthListener!(
          JSON.stringify({
            type: "device_code",
            verificationUri: "https://radius.example/device",
            verificationUriComplete: "javascript:alert(1)",
            userCode: "SAFE-CODE",
          })
        );
      });

      expect(openSpy).toHaveBeenLastCalledWith("https://radius.example/device");
    } finally {
      onOAuthSpy.mockRestore();
      loadCustomSpy.mockRestore();
      cancelSpy.mockRestore();
      copySpy.mockRestore();
      openSpy.mockRestore();
    }
  });
});
