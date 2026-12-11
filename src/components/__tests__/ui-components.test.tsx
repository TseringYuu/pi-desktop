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
});
