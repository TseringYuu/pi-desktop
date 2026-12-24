import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, RefreshCw, Search } from "lucide-react";
import { usePiStore } from "../store/usePiStore";
import type { PiModel, ThinkingLevel } from "../protocol/pi-rpc";
import { formatTokens } from "../lib/relative-time";
import { rankAndFilterModels } from "../lib/model-search";
import { useI18n } from "../i18n";

const THINKING_LABEL_KEY: Record<ThinkingLevel, `thinking.${ThinkingLevel}`> = {
  off: "thinking.off",
  minimal: "thinking.minimal",
  low: "thinking.low",
  medium: "thinking.medium",
  high: "thinking.high",
  xhigh: "thinking.xhigh",
  max: "thinking.max",
};

/**
 * Restrained architectural blue scale (light frost -> deep sapphire)
 * with subtle precision-instrument optical radiance — crisp satin dashes,
 * zero harsh neon haze.
 */
const BLUE_STOPS: ReadonlyArray<[number, number, number]> = [
  [189, 216, 247], // Cool frost ice blue (#BDD8F7)
  [140, 188, 246], // Soft sky blue (#8CBCF6)
  [90, 152, 242],  // Clean azure (#5A98F2)
  [50, 114, 232],  // Deep royal cobalt (#3272E8)
  [31, 84, 212],   // Rich sapphire (#1F54D4)
];

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function getBlueEnergyStyle(
  index: number,
  total: number
): { color: string; background: string; glow: string } {
  const t = total <= 1 ? 0.5 : Math.max(0, Math.min(1, index / (total - 1)));
  const scaled = t * (BLUE_STOPS.length - 1);
  const lowIdx = Math.floor(scaled);
  const highIdx = Math.min(BLUE_STOPS.length - 1, lowIdx + 1);
  const frac = scaled - lowIdx;

  const [r1, g1, b1] = BLUE_STOPS[lowIdx];
  const [r2, g2, b2] = BLUE_STOPS[highIdx];
  const r = Math.round(lerp(r1, r2, frac));
  const g = Math.round(lerp(g1, g2, frac));
  const b = Math.round(lerp(b1, b2, frac));

  const color = `rgb(${r}, ${g}, ${b})`;

  // Calm matte-satin bar; lowest dash emits zero glow
  if (t <= 0.05) {
    return { color, background: color, glow: "none" };
  }

  // Subtle, disciplined optical glow whose radius & intensity escalate smoothly
  const curve = Math.pow(t, 1.55);
  const tightRadius = (2 + curve * 4.5).toFixed(1);
  const tightAlpha = (0.14 + curve * 0.34).toFixed(2);
  const ambientRadius = (5 + curve * 9).toFixed(1);
  const ambientAlpha = (0.06 + curve * 0.22).toFixed(2);

  const glow = `0 0 ${tightRadius}px rgba(82, 150, 252, ${tightAlpha}), 0 0 ${ambientRadius}px rgba(37, 99, 235, ${ambientAlpha})`;

  return { color, background: color, glow };
}

/**
 * Integrated Model & Thinking Selector (right-aligned beside Send button).
 * - Model name on top.
 * - Directly beneath: unified blue dashed energy bar, light -> deep with escalating glow.
 * - Hovering/clicking dashes previews & sets exact thinking level; clicking model opens unified popover.
 */
export const ModelThinkingControl: React.FC = () => {
  const { t } = useI18n();
  const sessionState = usePiStore((s) => s.sessionState);
  const availableModels = usePiStore((s) => s.availableModels);
  const modelsRefreshing = usePiStore((s) => s.modelsRefreshing);
  const availableThinkingLevels = usePiStore((s) => s.availableThinkingLevels);
  const refreshAvailableModels = usePiStore((s) => s.refreshAvailableModels);
  const selectModel = usePiStore((s) => s.selectModel);
  const selectThinkingLevel = usePiStore((s) => s.selectThinkingLevel);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const currentModel = sessionState?.model;
  const currentLevel: ThinkingLevel = sessionState?.thinkingLevel ?? "off";

  useEffect(() => {
    const handler = () => setOpen(true);
    window.addEventListener("pi-desktop:open-model-picker", handler);
    return () => window.removeEventListener("pi-desktop:open-model-picker", handler);
  }, []);

  useEffect(() => {
    if (open) {
      setQuery("");
      setTimeout(() => searchRef.current?.focus(), 20);
      // Match Pi TUI `/model`: render cached snapshot immediately and refresh catalog in background
      void refreshAvailableModels({ force: false, silent: true });
    }
  }, [open, refreshAvailableModels]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const supportsOff = availableThinkingLevels.includes("off");
  const dashLevels = useMemo(
    () =>
      supportsOff
        ? availableThinkingLevels.filter((l) => l !== "off")
        : availableThinkingLevels,
    [availableThinkingLevels, supportsOff]
  );

  // Pi 1.10.0: llama.cpp chat-template effort levels turn thinking on even when server sets
  // `reasoning = off`, and GPT-6.3 Astra exposes `["low", "medium", "high", "xhigh"]` without `"off"`.
  // Trust Pi's `get_available_thinking_levels` directly whenever non-off levels are available.
  const supportsReasoning = dashLevels.length > 0;
  const currentDashCount = useMemo(() => {
    if (!supportsReasoning) return 0;
    if (currentLevel === "off") return 0;
    const idx = dashLevels.indexOf(currentLevel);
    return idx === -1 ? 0 : idx + 1;
  }, [supportsReasoning, currentLevel, dashLevels]);

  const previewCount = hoverIdx !== null ? hoverIdx + 1 : currentDashCount;
  const previewLevel: ThinkingLevel | null =
    hoverIdx !== null ? dashLevels[hoverIdx] ?? null : null;

  const groupedModels = useMemo(() => {
    const ranked = rankAndFilterModels(availableModels, query);
    const map = new Map<string, PiModel[]>();
    for (const m of ranked) {
      const list = map.get(m.provider) ?? [];
      list.push(m);
      map.set(m.provider, list);
    }
    return Array.from(map.entries());
  }, [availableModels, query]);

  const handleDashClick = (e: React.MouseEvent, idx: number) => {
    e.stopPropagation();
    if (!supportsReasoning) return;
    const targetLevel = dashLevels[idx];
    if (!targetLevel) return;
    if (supportsOff && currentLevel === targetLevel && idx === 0) {
      void selectThinkingLevel("off");
    } else {
      void selectThinkingLevel(targetLevel);
    }
  };

  const modelLabel = currentModel
    ? currentModel.name || currentModel.id
    : t("model.select");

  const visualDashCount = supportsReasoning ? dashLevels.length : 4;

  return (
    <div ref={rootRef} className="relative">
      {/* Model name on top, unified blue dashed energy bar horizontally centered beneath */}
      <div
        className="group relative flex flex-col items-center justify-center rounded-lg px-2 py-1 transition-colors select-none"
        style={{
          background: open ? "var(--bg-surface-hover)" : "transparent",
        }}
      >
        {/* Hover level micro-tooltip */}
        {supportsReasoning && previewLevel && (
          <div
            className="pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 z-30 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium whitespace-nowrap"
            style={{
              background: "var(--bg-elevated)",
              color: "var(--text-primary)",
              boxShadow: "var(--shadow-popover)",
            }}
          >
            {t("thinking.tooltip", { level: t(THINKING_LABEL_KEY[previewLevel]) })}
          </div>
        )}

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex items-center justify-center gap-1 bg-transparent border-none p-0 text-center cursor-pointer"
          title={
            currentModel
              ? `${currentModel.provider}/${currentModel.id}${
                  currentModel.label ? ` · ${currentModel.label}` : ""
                } · ${t("thinking.tooltip", {
                  level: t(THINKING_LABEL_KEY[currentLevel]),
                })} (Ctrl+L)`
              : `${t("model.select")} (Ctrl+L)`
          }
        >
          <span
            className="max-w-[200px] truncate text-[12.5px] font-medium leading-[16px]"
            style={{ color: "var(--text-primary)" }}
          >
            {modelLabel}
          </span>
          <ChevronDown
            size={12}
            strokeWidth={1.8}
            className="shrink-0 transition-transform duration-150"
            style={{
              color: "var(--text-tertiary)",
              transform: open ? "rotate(180deg)" : "rotate(0deg)",
            }}
          />
        </button>

        {/* Unified Blue Dashed Energy Bar with refined ambient under-reflection */}
        <div
          className="relative mt-[5px] flex items-center gap-[3.5px] overflow-visible"
          onMouseLeave={() => setHoverIdx(null)}
          role="group"
          aria-label={t("thinking.tooltip", { level: t(THINKING_LABEL_KEY[currentLevel]) })}
        >
          {/* Diffused architectural ambient underglow (pure radial-gradient — avoids WKWebView Metal blur() tile artifact) */}
          {supportsReasoning && previewCount > 1 && (
            <span
              aria-hidden="true"
              data-testid="thinking-ambient-glow"
              className="pointer-events-none absolute left-0 top-1/2 -translate-y-1/2 transition-[width,opacity] duration-200"
              style={{
                width: `${(previewCount / visualDashCount) * 100}%`,
                height: "18px",
                background:
                  "radial-gradient(ellipse 68% 60% at 62% 50%, rgba(58, 128, 242, 0.28) 0%, rgba(31, 84, 212, 0.12) 48%, transparent 78%)",
                opacity: Math.min(1, (previewCount - 1) / Math.max(1, visualDashCount - 1)),
              }}
            />
          )}

          {Array.from({ length: visualDashCount }).map((_, idx) => {
            const isLit = supportsReasoning && idx < previewCount;
            const energy = getBlueEnergyStyle(idx, visualDashCount);

            return (
              <button
                key={idx}
                type="button"
                disabled={!supportsReasoning}
                onMouseEnter={() => supportsReasoning && setHoverIdx(idx)}
                onClick={(e) => handleDashClick(e, idx)}
                className="relative z-10 py-[4px] -my-[4px] bg-transparent border-none p-0 cursor-pointer disabled:cursor-default overflow-visible"
                aria-label={
                  supportsReasoning && dashLevels[idx]
                    ? t("thinking.tooltip", { level: t(THINKING_LABEL_KEY[dashLevels[idx]]) })
                    : t("model.unsupported")
                }
              >
                <span
                  className="block rounded-full transition-all duration-200"
                  style={{
                    width: visualDashCount >= 6 ? "13px" : "16px",
                    height: "2.5px",
                    background: isLit ? energy.background : "var(--energy-track)",
                    opacity: supportsReasoning ? (isLit ? 1 : 0.62) : 0.28,
                    boxShadow: isLit ? energy.glow : "none",
                  }}
                />
              </button>
            );
          })}
        </div>
      </div>

      {/* Unified Model & Thinking Popover — right-aligned */}
      {open && (
        <div
          className="absolute bottom-[calc(100%+10px)] right-0 z-50 w-[352px] rounded-xl overflow-hidden"
          style={{
            background: "var(--bg-elevated)",
            boxShadow: "var(--shadow-popover)",
          }}
        >
          {/* Search Input */}
          <div
            className="flex items-center gap-2 px-3 py-2.5"
            style={{ borderBottom: "1px solid var(--border-subtle)" }}
          >
            <Search size={13.5} style={{ color: "var(--text-tertiary)" }} className="shrink-0" />
            <input
              ref={searchRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("model.searchPlaceholder")}
              className="w-full bg-transparent border-none outline-none text-[12.5px]"
              style={{ color: "var(--text-primary)" }}
            />
            <span
              className="text-[10.5px] font-mono shrink-0"
              style={{ color: "var(--text-faint)" }}
            >
              ^L
            </span>
          </div>

          {/* Model Catalog Status & Force Refresh Bar */}
          <div
            className="flex items-center justify-between gap-2 px-3 py-1.5"
            style={{
              borderBottom: "1px solid var(--border-subtle)",
              background: "var(--bg-surface)",
            }}
          >
            <span
              className="text-[11px] truncate"
              style={{ color: "var(--text-tertiary)" }}
            >
              {modelsRefreshing
                ? t("model.refreshing")
                : t("model.count", { count: availableModels.length })}
            </span>
            <button
              type="button"
              disabled={modelsRefreshing}
              onClick={() => void refreshAvailableModels({ force: true, silent: false })}
              data-testid="refresh-models-btn"
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] border-none bg-transparent cursor-pointer transition-colors disabled:opacity-50 shrink-0"
              style={{ color: "var(--text-secondary)" }}
              onMouseEnter={(e) => {
                if (!modelsRefreshing) {
                  e.currentTarget.style.color = "var(--text-primary)";
                  e.currentTarget.style.background = "var(--bg-surface-hover)";
                }
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.color = "var(--text-secondary)";
                e.currentTarget.style.background = "transparent";
              }}
              title={t("model.refreshCatalog")}
            >
              <RefreshCw
                size={11}
                className={modelsRefreshing ? "animate-spin" : ""}
              />
              <span>{t("model.refreshCatalog")}</span>
            </button>
          </div>

          {/* Model List */}
          <div className="max-h-[260px] overflow-y-auto py-1.5">
            {groupedModels.length === 0 ? (
              <div
                className="px-3 py-6 text-center text-[12px]"
                style={{ color: "var(--text-tertiary)" }}
              >
                {t("model.noMatch")}
              </div>
            ) : (
              groupedModels.map(([provider, models]) => (
                <div key={provider} className="mb-1 last:mb-0">
                  <div
                    className="px-3 py-1 text-[10.5px] font-medium tracking-wider uppercase"
                    style={{ color: "var(--text-tertiary)" }}
                  >
                    {provider}
                  </div>
                  {models.map((m) => {
                    const isSelected =
                      currentModel?.provider === m.provider && currentModel?.id === m.id;
                    return (
                      <button
                        key={`${m.provider}/${m.id}`}
                        type="button"
                        onClick={() => {
                          void selectModel(m.provider, m.id);
                          setOpen(false);
                        }}
                        className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left border-none bg-transparent cursor-pointer transition-colors"
                        style={{
                          background: isSelected ? "var(--bg-surface-active)" : "transparent",
                        }}
                        onMouseEnter={(e) => {
                          if (!isSelected) e.currentTarget.style.background = "var(--bg-surface-hover)";
                        }}
                        onMouseLeave={(e) => {
                          if (!isSelected) e.currentTarget.style.background = "transparent";
                        }}
                      >
                        <div className="min-w-0 flex items-center gap-2">
                          <span className="w-3.5 shrink-0 flex items-center justify-center">
                            {isSelected && (
                              <Check size={13} style={{ color: "var(--text-primary)" }} />
                            )}
                          </span>
                          <div className="min-w-0 flex items-center gap-1.5">
                            <span
                              className="truncate text-[12.5px] font-medium"
                              style={{ color: "var(--text-primary)" }}
                            >
                              {m.name || m.id}
                            </span>
                            {m.label && (
                              <span
                                className="shrink-0 max-w-[116px] truncate rounded px-1.5 py-0.5 text-[10px] font-mono leading-none"
                                style={{
                                  background: "var(--bg-surface-active)",
                                  color: "var(--text-tertiary)",
                                }}
                                title={m.label}
                              >
                                {m.label}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {m.contextWindow > 0 && (
                            <span
                              className="text-[11px] font-mono tabular-nums"
                              style={{ color: "var(--text-tertiary)" }}
                            >
                              {formatTokens(m.contextWindow)}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>

          {/* Integrated Blue Energy Reasoning Selector */}
          <div
            className="px-3 py-2.5"
            style={{
              borderTop: "1px solid var(--border-subtle)",
              background: "var(--bg-surface)",
            }}
          >
            <div className="flex items-center justify-between mb-2">
              <span
                className="text-[11px] font-medium"
                style={{ color: "var(--text-secondary)" }}
              >
                {t("model.reasoning")}
              </span>
              <span
                className="text-[11px] font-mono"
                style={{ color: "var(--text-tertiary)" }}
              >
                {supportsReasoning ? t(THINKING_LABEL_KEY[currentLevel]) : t("model.unsupported")} · ⇧Tab
              </span>
            </div>

            {supportsReasoning ? (
              <div className="flex items-center gap-1">
                {availableThinkingLevels.map((level) => {
                  const isActive = currentLevel === level;
                  const dashPos = dashLevels.indexOf(level);
                  const isLit =
                    level !== "off" &&
                    (isActive || (dashPos >= 0 && dashPos < currentDashCount));
                  const energy =
                    dashPos >= 0 ? getBlueEnergyStyle(dashPos, dashLevels.length) : null;

                  return (
                    <button
                      key={level}
                      type="button"
                      onClick={() => void selectThinkingLevel(level)}
                      className="flex-1 flex flex-col items-center gap-1.5 rounded-md py-1.5 px-1 border-none cursor-pointer transition-colors"
                      style={{
                        background: isActive ? "var(--bg-surface-active)" : "transparent",
                        color: isActive ? "var(--text-primary)" : "var(--text-tertiary)",
                      }}
                    >
                      <span
                        className="w-full max-w-[28px] h-[3px] rounded-full transition-all duration-200"
                        style={{
                          background:
                            isLit && energy ? energy.background : "var(--energy-track)",
                          boxShadow: isLit && energy ? energy.glow : "none",
                        }}
                      />
                      <span className="text-[10px] leading-none font-medium">
                        {t(THINKING_LABEL_KEY[level])}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div
                className="text-[11.5px]"
                style={{ color: "var(--text-tertiary)" }}
              >
                {t("model.reasoningUnsupportedDesc")}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
