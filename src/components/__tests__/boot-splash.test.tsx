// @vitest-environment happy-dom
import { StrictMode } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BootSplash } from "../BootSplash";
import { usePiStore } from "../../store/usePiStore";

vi.mock("../../i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
const initial = usePiStore.getState();
describe("inline startup", () => {
  beforeEach(() => usePiStore.setState(initial, true));
  afterEach(cleanup);
  it("does not enforce any minimum intro or exit timer", () => {
    const view = render(<StrictMode><BootSplash /></StrictMode>);
    expect(screen.getByRole("status")).toBeTruthy();
    view.unmount();
    usePiStore.setState({ initialized: true });
    render(<BootSplash />);
    expect(screen.queryByRole("status", { hidden: true })).toBeNull();
  });
  it("offers the new-session escape immediately", () => {
    const skip = vi.fn();
    usePiStore.setState({ startupStage: "session-scan", skipStartupScan: skip });
    render(<BootSplash />);
    fireEvent.click(screen.getByRole("button"));
    expect(skip).toHaveBeenCalledTimes(1);
  });
  it("keeps scratch separate until the user explicitly appends it", () => {
    const setComposerText = vi.fn();
    const view = render(<BootSplash />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "scratch" } });
    usePiStore.setState({ initialized: true, activeRuntimeId: 3, composerText: "old", setComposerText });
    view.rerender(<BootSplash />);
    expect(setComposerText).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button"));
    expect(setComposerText).toHaveBeenCalledWith("old\nscratch", { coalesce: false });
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
