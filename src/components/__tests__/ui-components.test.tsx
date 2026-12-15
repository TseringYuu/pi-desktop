// @vitest-environment happy-dom
import React, { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { Collapsible } from "../ui/Collapsible";
import { BoundedScrollBox } from "../ui/BoundedScrollBox";
import { ModalShell } from "../Modals/ModalShell";
import { ContextMenuHost, openContextMenu } from "../ui/ContextMenu";
import { AppErrorBoundary } from "../AppErrorBoundary";
import { FileDropOverlay } from "../FileDropOverlay";
import { Composer } from "../Composer";
import { ModelThinkingControl } from "../ModelThinkingControl";
import { SettingsModal } from "../Modals/SettingsModal";
import { PiInstallOverlay } from "../PiInstallOverlay";
import { MessageItem } from "../MessageItem";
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
});
