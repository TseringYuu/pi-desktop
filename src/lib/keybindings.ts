/**
 * Pi CLI v1.10.0 `keybindings.json` parser, matcher, and formatter.
 *
 * Strictly aligned with `@earendil-works/pi-coding-agent/docs/keybindings.md`:
 * - A configured string or string[] replaces the default for that action.
 * - An empty array `[]` disables that action's keybinding.
 * - Supports modifiers `ctrl`, `shift`, `alt`, `super` combined with letters,
 *   digits, special keys (`escape`/`esc`, `enter`/`return`, `tab`, `space`,
 *   `backspace`, `delete`, `insert`, `clear`, `home`, `end`, `pageUp`, `pageDown`,
 *   `up`, `down`, `left`, `right`), function keys (`f1`–`f12`), and symbols.
 */

export type PiKeybindingOverrides = Record<string, unknown>;

export interface ParsedKeyChord {
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  super: boolean;
  /** Normalized canonical key token (lowercase, e.g. "l", "tab", "arrowup", "escape", "enter") */
  key: string;
}

export interface KeyEventLike {
  key: string;
  code?: string;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

/**
 * Default keybindings for actions supported by pi desktop (aligned with Pi CLI v1.10.0).
 * User overrides in `~/.pi/agent/keybindings.json` replace these per action ID.
 */
export const PI_ACTION_DEFAULT_CHORDS: Record<string, readonly string[]> = {
  // Composer
  "tui.input.submit": ["enter"],
  "tui.input.newLine": ["shift+enter", "ctrl+j"],
  "app.message.followUp": ["alt+enter"],
  "app.message.dequeue": ["alt+up"],
  "tui.editor.historyPrevious": [],
  "tui.editor.historyNext": [],

  // Application & interruption
  "app.interrupt": ["escape"],

  // Models & Thinking
  "app.model.select": ["ctrl+l"],
  "app.model.cycleForward": ["ctrl+p"],
  "app.thinking.cycle": ["shift+tab"],
  "app.thinking.toggle": ["ctrl+t"],

  // Transcript
  "app.tools.expand": ["ctrl+o"],
  "app.message.copy": ["ctrl+x"],
  "tui.altScreen.search": ["ctrl+shift+f", "super+shift+f"],
  "tui.altScreen.previousPrompt": ["ctrl+shift+up", "ctrl+up"],
  "tui.altScreen.nextPrompt": ["ctrl+shift+down", "ctrl+down"],

  // Sessions (unbound by default in Pi CLI; active if user binds them in keybindings.json)
  "app.session.new": [],
  "app.session.tree": [],
  "app.session.fork": [],
  "app.session.resume": [],
};

const SPECIAL_KEY_ALIASES: Record<string, string> = {
  esc: "escape",
  escape: "escape",
  return: "enter",
  enter: "enter",
  tab: "tab",
  space: " ",
  " ": " ",
  backspace: "backspace",
  delete: "delete",
  del: "delete",
  insert: "insert",
  clear: "clear",
  home: "home",
  end: "end",
  pageup: "pageup",
  pagedown: "pagedown",
  up: "arrowup",
  arrowup: "arrowup",
  down: "arrowdown",
  arrowdown: "arrowdown",
  left: "arrowleft",
  arrowleft: "arrowleft",
  right: "arrowright",
  arrowright: "arrowright",
};

const SHIFTED_SYMBOLS = new Set([
  "!", "@", "#", "$", "%", "^", "&", "*", "(", ")", "_", "+",
  "{", "}", "|", ":", "\"", "<", ">", "?", "~",
]);

/**
 * Parse a Pi CLI key chord string such as `"ctrl+shift+up"`, `"shift+tab"`,
 * `"super+k"`, `"alt+enter"`, or `"ctrl++"` into a normalized chord object.
 */
export function parseKeyChord(raw: string): ParsedKeyChord | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Handle literal "+" key cleanly (e.g. "ctrl++" or "+")
  let tokens: string[];
  if (trimmed === "+") {
    tokens = ["+"];
  } else if (trimmed.endsWith("++")) {
    const prefix = trimmed.slice(0, -2);
    tokens = [...prefix.split("+").filter(Boolean), "+"];
  } else {
    tokens = trimmed.split("+").map((t) => t.trim()).filter(Boolean);
  }
  if (tokens.length === 0) return null;

  const chord: ParsedKeyChord = {
    ctrl: false,
    shift: false,
    alt: false,
    super: false,
    key: "",
  };

  for (let i = 0; i < tokens.length; i++) {
    const lower = tokens[i].toLowerCase();
    const isLast = i === tokens.length - 1;
    if (!isLast) {
      if (lower === "ctrl" || lower === "control") {
        chord.ctrl = true;
        continue;
      }
      if (lower === "shift") {
        chord.shift = true;
        continue;
      }
      if (lower === "alt" || lower === "option" || lower === "opt" || lower === "meta") {
        chord.alt = true;
        continue;
      }
      if (lower === "super" || lower === "cmd" || lower === "command") {
        chord.super = true;
        continue;
      }
      return null;
    }

    const mapped = SPECIAL_KEY_ALIASES[lower];
    if (mapped) {
      chord.key = mapped;
    } else if (/^f([1-9]|1[0-2])$/.test(lower)) {
      chord.key = lower;
    } else if (tokens[i].length === 1) {
      chord.key = lower;
    } else {
      return null;
    }
  }

  return chord.key ? chord : null;
}

/**
 * Resolve the active key chord strings for an action ID using Pi CLI semantics:
 * - Missing override -> default chords
 * - String override -> `[override]`
 * - String[] override -> filtered string[] (`[]` disables the action!)
 */
export function resolveActionBindings(
  actionId: string,
  overrides: PiKeybindingOverrides | null | undefined,
  fallbackDefaults: readonly string[] = PI_ACTION_DEFAULT_CHORDS[actionId] ?? []
): string[] {
  if (overrides && Object.prototype.hasOwnProperty.call(overrides, actionId)) {
    const raw = overrides[actionId];
    if (typeof raw === "string") {
      const s = raw.trim();
      return s ? [s] : [];
    }
    if (Array.isArray(raw)) {
      return raw
        .filter((item): item is string => typeof item === "string")
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }
  return [...fallbackDefaults];
}

export function hasCustomBinding(
  actionId: string,
  overrides: PiKeybindingOverrides | null | undefined
): boolean {
  if (!overrides || !Object.prototype.hasOwnProperty.call(overrides, actionId)) {
    return false;
  }
  const raw = overrides[actionId];
  return typeof raw === "string" || Array.isArray(raw);
}

/**
 * Match a DOM KeyboardEvent against a single Pi CLI chord string.
 * Handles macOS Option/Alt dead-key character remapping via `event.code`.
 */
export function matchesKeyChord(event: KeyEventLike, rawChord: string): boolean {
  const parsed = parseKeyChord(rawChord);
  if (!parsed) return false;

  if (Boolean(event.ctrlKey) !== parsed.ctrl) return false;
  if (Boolean(event.altKey) !== parsed.alt) return false;
  if (Boolean(event.metaKey) !== parsed.super) return false;

  // Shifted punctuation like "?" or ":" naturally arrives with shiftKey=true even if written without `shift+`
  const implicitShift = SHIFTED_SYMBOLS.has(parsed.key);
  if (!implicitShift && Boolean(event.shiftKey) !== parsed.shift) {
    return false;
  }
  if (implicitShift && !event.shiftKey) {
    return false;
  }

  const evKeyLower = (event.key || "").toLowerCase();
  const normalizedEvKey = SPECIAL_KEY_ALIASES[evKeyLower] ?? evKeyLower;
  if (normalizedEvKey === parsed.key) {
    return true;
  }

  // On macOS, Alt+<letter/digit> remaps `event.key` to Unicode characters (e.g. Alt+t -> "†");
  // fall back to physical key `event.code` (`KeyT`, `Digit1`) when Alt is held.
  if (event.altKey && event.code) {
    if (/^[a-z]$/.test(parsed.key) && event.code === `Key${parsed.key.toUpperCase()}`) {
      return true;
    }
    if (/^[0-9]$/.test(parsed.key) && event.code === `Digit${parsed.key}`) {
      return true;
    }
  }

  return false;
}

/**
 * Check whether a KeyboardEvent triggers a Pi CLI action given active `keybindings.json` overrides.
 */
export function matchesPiAction(
  event: KeyEventLike,
  actionId: string,
  overrides: PiKeybindingOverrides | null | undefined,
  fallbackDefaults?: readonly string[]
): boolean {
  const bindings = resolveActionBindings(actionId, overrides, fallbackDefaults);
  for (const chord of bindings) {
    if (matchesKeyChord(event, chord)) {
      return true;
    }
  }
  return false;
}

const DISPLAY_TOKEN_MAP: Record<string, string> = {
  ctrl: "Ctrl",
  control: "Ctrl",
  shift: "Shift",
  alt: "Alt",
  option: "Alt",
  super: "Cmd",
  cmd: "Cmd",
  escape: "Esc",
  esc: "Esc",
  enter: "Enter",
  return: "Enter",
  tab: "Tab",
  space: "Space",
  backspace: "Backspace",
  delete: "Delete",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
  up: "Up",
  down: "Down",
  left: "Left",
  right: "Right",
};

export function formatKeyChordDisplay(chord: string): string {
  const trimmed = chord.trim();
  if (!trimmed) return "";
  if (trimmed === "+") return "+";
  const parts = trimmed.endsWith("++")
    ? [...trimmed.slice(0, -2).split("+").filter(Boolean), "+"]
    : trimmed.split("+").filter(Boolean);
  return parts
    .map((part) => {
      const lower = part.toLowerCase();
      if (DISPLAY_TOKEN_MAP[lower]) return DISPLAY_TOKEN_MAP[lower];
      if (/^f([1-9]|1[0-2])$/.test(lower)) return lower.toUpperCase();
      if (part.length === 1) return part.toUpperCase();
      return part;
    })
    .join("+");
}
