// @vitest-environment happy-dom
import { StrictMode } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ initialized: false, reducedMotion: false, startupStage: "", skipStartupScan: null as (() => void) | null }));
vi.mock("../../store/usePiStore", () => ({
  usePiStore: (selector: (value: { initialized: boolean }) => unknown) => selector(state),
}));
vi.mock("../../i18n", () => ({ useI18n: () => ({ t: () => "Connecting to Pi..." }) }));
vi.mock("../Logo", () => ({
  AnimatedPiLogo: () => null,
  LOGO_INTRO_MS: 1000,
  prefersReducedMotion: () => state.reducedMotion,
}));
import { BootSplash } from "../BootSplash";

describe("BootSplash", () => {
  beforeEach(() => { vi.useFakeTimers(); state.initialized = false; state.reducedMotion = false; state.startupStage = ""; state.skipStartupScan = null; });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it("removes the status node after the exit transition in StrictMode", () => {
    const view = render(<StrictMode><BootSplash /></StrictMode>);
    expect(screen.getByRole("status")).toBeTruthy();
    act(() => vi.advanceTimersByTime(1120));
    state.initialized = true;
    view.rerender(<StrictMode><BootSplash /></StrictMode>);
    act(() => vi.advanceTimersByTime(420));
    expect(screen.queryByRole("status", { hidden: true })).toBeNull();
  });

  it("shows the scan escape only when offered and cleans up on unmount", () => {
    state.startupStage = "session-scan";
    state.skipStartupScan = vi.fn();
    const view = render(<BootSplash />);
    act(() => vi.advanceTimersByTime(1120));
    screen.getByRole("button").click();
    expect(state.skipStartupScan).toHaveBeenCalledTimes(1);
    state.initialized = true;
    state.skipStartupScan = null;
    view.rerender(<BootSplash />);
    expect(screen.queryByRole("button")).toBeNull();
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("waits for initialization even with reduced motion", () => {
    state.reducedMotion = true;
    const view = render(<BootSplash />);
    act(() => vi.advanceTimersByTime(10000));
    expect(screen.getByRole("status")).toBeTruthy();
    state.initialized = true;
    view.rerender(<BootSplash />);
    act(() => vi.advanceTimersByTime(420));
    expect(screen.queryByRole("status", { hidden: true })).toBeNull();
  });
});
