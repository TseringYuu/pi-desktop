import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

/**
 * Refined minimalist toggle switch (replaces raw browser switches/checkboxes).
 */
export const Switch: React.FC<{
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}> = ({ checked, onChange, disabled = false }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    disabled={disabled}
    onClick={() => !disabled && onChange(!checked)}
    className="relative inline-flex items-center shrink-0 w-[36px] h-[20px] rounded-full p-0 cursor-pointer disabled:opacity-40 disabled:cursor-default"
    style={{
      background: checked ? "var(--accent-solid)" : "var(--bg-surface-active)",
      border: `1px solid ${checked ? "transparent" : "var(--border-medium)"}`,
      transition: "background-color 180ms cubic-bezier(0.22, 1, 0.36, 1), border-color 180ms ease",
    }}
  >
    <span
      className="block w-[14px] h-[14px] rounded-full"
      style={{
        background: checked ? "var(--accent-solid-fg)" : "var(--text-secondary)",
        boxShadow: "0 1px 2px rgba(0, 0, 0, 0.28)",
        transform: checked ? "translateX(18px)" : "translateX(2px)",
        transition: "transform 180ms cubic-bezier(0.22, 1, 0.36, 1), background-color 180ms ease",
      }}
    />
  </button>
);

/**
 * Refined minimalist checkbox (replaces native browser `<input type="checkbox">`).
 */
export const Checkbox: React.FC<{
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  label?: React.ReactNode;
}> = ({ checked, onChange, disabled = false, label }) => (
  <button
    type="button"
    role="checkbox"
    aria-checked={checked}
    disabled={disabled}
    onClick={() => !disabled && onChange(!checked)}
    className="inline-flex items-center gap-2 bg-transparent border-none p-0 text-left cursor-pointer disabled:opacity-40 disabled:cursor-default select-none"
    style={{ color: "var(--text-secondary)" }}
  >
    <span
      className="inline-flex items-center justify-center w-[15px] h-[15px] rounded-[4.5px] shrink-0 transition-all duration-150"
      style={{
        background: checked ? "var(--accent-solid)" : "var(--bg-canvas)",
        border: `1px solid ${checked ? "var(--accent-solid)" : "var(--border-strong)"}`,
        color: "var(--accent-solid-fg)",
      }}
    >
      {checked && <Check size={10.5} strokeWidth={2.6} />}
    </span>
    {label && <span className="leading-snug">{label}</span>}
  </button>
);

export interface SelectOption {
  value: string;
  label: string;
}

/**
 * Compute viewport-fixed coordinates for a portaled Select listbox so opening
 * the popover NEVER mutates ancestor scrollHeight / scrollWidth or triggers
 * scrollbar reflow inside modals and forms.
 */
function computeSelectMenuStyle(
  triggerEl: HTMLElement,
  optionCount: number,
  fullWidth: boolean
): React.CSSProperties {
  const rect = triggerEl.getBoundingClientRect();
  const estHeight = Math.min(220, optionCount * 30 + 10);
  const gap = 5;
  const edgePad = 8;
  const spaceBelow = window.innerHeight - rect.bottom - gap - edgePad;
  const spaceAbove = rect.top - gap - edgePad;
  const openUp = spaceBelow < estHeight && spaceAbove > spaceBelow;

  const style: React.CSSProperties = {
    position: "fixed",
    zIndex: 120,
    maxHeight: Math.min(220, Math.max(96, openUp ? spaceAbove : spaceBelow)),
    background: "var(--bg-elevated)",
    boxShadow: "var(--shadow-popover)",
  };

  if (openUp) {
    style.bottom = window.innerHeight - rect.top + gap;
  } else {
    style.top = rect.bottom + gap;
  }

  if (fullWidth) {
    style.left = rect.left;
    style.width = rect.width;
  } else {
    const minW = Math.max(164, rect.width);
    style.minWidth = minW;
    style.right = Math.max(edgePad, window.innerWidth - rect.right);
  }

  return style;
}

/**
 * Custom minimalist popover Select dropdown (eliminates ugly native OS `<select>`).
 * Portaled to `document.body` with fixed viewport coordinates so opening the menu
 * never shifts surrounding form layout or modal scrollbars.
 */
export const Select: React.FC<{
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  fullWidth?: boolean;
  mono?: boolean;
}> = ({ value, options, onChange, fullWidth = false, mono = false }) => {
  const [open, setOpen] = useState(false);
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const selected = options.find((o) => o.value === value) ?? options[0];

  const syncMenuPosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    // Close gracefully if the trigger has scrolled completely out of view
    if (rect.bottom < 0 || rect.top > window.innerHeight) {
      setOpen(false);
      return;
    }
    setMenuStyle(computeSelectMenuStyle(el, options.length, fullWidth));
  }, [options.length, fullWidth]);

  const handleToggle = () => {
    if (!open) {
      if (triggerRef.current) {
        setMenuStyle(computeSelectMenuStyle(triggerRef.current, options.length, fullWidth));
      }
      setOpen(true);
    } else {
      setOpen(false);
    }
  };

  useEffect(() => {
    if (!open) return;

    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    };

    const onScroll = (e: Event) => {
      const target = e.target as Node | null;
      if (target && menuRef.current?.contains(target)) return;
      syncMenuPosition();
    };

    const onResize = () => syncMenuPosition();

    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open, syncMenuPosition]);

  return (
    <div className={fullWidth ? "w-full" : "inline-flex"}>
      <button
        ref={triggerRef}
        type="button"
        onClick={handleToggle}
        className={`h-[30px] inline-flex items-center justify-between gap-2.5 rounded-lg px-2.5 text-[12px] cursor-pointer transition-colors ${
          fullWidth ? "w-full" : "w-[164px]"
        } ${mono ? "font-mono" : ""}`}
        style={{
          background: open ? "var(--bg-surface-active)" : "var(--bg-elevated)",
          color: "var(--text-primary)",
          border: `1px solid ${open ? "var(--border-strong)" : "var(--border-medium)"}`,
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className="truncate">{selected?.label ?? value}</span>
        <ChevronDown
          size={12.5}
          strokeWidth={1.8}
          className="shrink-0 transition-transform duration-150"
          style={{
            color: "var(--text-tertiary)",
            transform: open ? "rotate(180deg)" : "rotate(0deg)",
          }}
        />
      </button>

      {open &&
        menuStyle &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            className="rounded-xl py-1 overflow-y-auto"
            style={menuStyle}
          >
            {options.map((opt) => {
              const isSelected = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-3 px-2.5 py-1.5 text-left text-[12px] border-none bg-transparent cursor-pointer transition-colors ${
                    mono ? "font-mono" : ""
                  }`}
                  style={{
                    background: isSelected ? "var(--bg-surface-active)" : "transparent",
                    color: isSelected ? "var(--text-primary)" : "var(--text-secondary)",
                  }}
                  onMouseEnter={(e) => {
                    if (!isSelected) e.currentTarget.style.background = "var(--bg-surface-hover)";
                  }}
                  onMouseLeave={(e) => {
                    if (!isSelected) e.currentTarget.style.background = "transparent";
                  }}
                >
                  <span className="truncate">{opt.label}</span>
                  {isSelected && (
                    <Check
                      size={12}
                      strokeWidth={2.2}
                      style={{ color: "var(--text-primary)" }}
                      className="shrink-0"
                    />
                  )}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </div>
  );
};

/**
 * Refined recessed segmented pill control for modal headers / scopes.
 */
export const SegmentedControl = <T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) => (
  <div
    className="inline-flex items-center rounded-lg p-[2.5px] text-[11.5px]"
    style={{
      background: "var(--bg-surface)",
      border: "1px solid var(--border-subtle)",
    }}
  >
    {options.map((opt) => {
      const active = opt.value === value;
      return (
        <button
          key={opt.value}
          type="button"
          onClick={() => onChange(opt.value)}
          className="rounded-[6px] px-2.5 py-1 border-none cursor-pointer transition-all duration-150 font-medium"
          style={{
            background: active ? "var(--bg-elevated)" : "transparent",
            color: active ? "var(--text-primary)" : "var(--text-tertiary)",
            boxShadow: active
              ? "0 1px 2px rgba(0,0,0,0.22), 0 0 0 1px var(--border-subtle)"
              : "none",
          }}
        >
          {opt.label}
        </button>
      );
    })}
  </div>
);

/**
 * Clean recessed numeric input without ugly browser stepper arrows.
 */
export const NumberField: React.FC<{
  value: number;
  onCommit: (value: number) => void;
  widthClass?: string;
}> = ({ value, onCommit, widthClass = "w-24" }) => {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  return (
    <input
      type="number"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        const n = Number(draft);
        if (Number.isFinite(n) && n >= 0) onCommit(Math.floor(n));
        else setDraft(String(value));
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.currentTarget.blur();
        }
      }}
      className={`pi-field-input ${widthClass} h-[30px] rounded-lg px-2.5 text-right text-[12px] font-mono tabular-nums`}
    />
  );
};
