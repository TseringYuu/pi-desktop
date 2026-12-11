import type {
  ComposerAttachment,
  ComposerFileAttachment,
} from "../store/types";

export interface ComposerSnapshot {
  text: string;
  attachments: ComposerAttachment[];
  files: ComposerFileAttachment[];
  cursor: number;
  timestamp: number;
}

export interface ComposerHistoryState {
  undoStack: ComposerSnapshot[];
  redoStack: ComposerSnapshot[];
  lastCoalesceAt: number;
}

export const COMPOSER_HISTORY_LIMIT = 80;
export const COMPOSER_COALESCE_MS = 550;

export function emptyComposerHistory(): ComposerHistoryState {
  return {
    undoStack: [],
    redoStack: [],
    lastCoalesceAt: 0,
  };
}

export function snapshotsEqual(
  a: Pick<ComposerSnapshot, "text" | "attachments" | "files">,
  b: Pick<ComposerSnapshot, "text" | "attachments" | "files">
): boolean {
  if (a.text !== b.text) return false;
  if (a.attachments.length !== b.attachments.length) return false;
  if (a.files.length !== b.files.length) return false;
  for (let i = 0; i < a.attachments.length; i++) {
    if (a.attachments[i].id !== b.attachments[i].id) return false;
  }
  for (let i = 0; i < a.files.length; i++) {
    if (a.files[i].id !== b.files[i].id) return false;
  }
  return true;
}

/**
 * Records the state BEFORE a mutation into the undo stack.
 * - When `coalesce` is true (normal single-char typing within COMPOSER_COALESCE_MS),
 *   rapid keystrokes merge into a single undo checkpoint so `Cmd+Z` undoes phrases cleanly.
 * - Structural edits (paste, file/image drop, atomic block deletion, attachment removal,
 *   `@file` completion, prompt history recall) pass `coalesce: false` so every block edit
 *   is individually undoable.
 */
export function pushComposerUndo(
  history: ComposerHistoryState,
  prevSnapshot: Omit<ComposerSnapshot, "timestamp">,
  nextState: Pick<ComposerSnapshot, "text" | "attachments" | "files">,
  options?: { coalesce?: boolean; now?: number }
): ComposerHistoryState {
  if (snapshotsEqual(prevSnapshot, nextState)) {
    return history;
  }

  const now = options?.now ?? Date.now();
  const coalesce = Boolean(options?.coalesce);
  const canCoalesce =
    coalesce &&
    history.undoStack.length > 0 &&
    now - history.lastCoalesceAt <= COMPOSER_COALESCE_MS;

  if (canCoalesce) {
    return {
      undoStack: history.undoStack,
      redoStack: [],
      lastCoalesceAt: now,
    };
  }

  const entry: ComposerSnapshot = {
    text: prevSnapshot.text,
    attachments: [...prevSnapshot.attachments],
    files: [...prevSnapshot.files],
    cursor: prevSnapshot.cursor,
    timestamp: now,
  };

  // Avoid pushing a duplicate consecutive checkpoint with identical text + attachments + files
  const prevTop = history.undoStack[history.undoStack.length - 1];
  if (prevTop && snapshotsEqual(prevTop, entry)) {
    return {
      undoStack: history.undoStack,
      redoStack: [],
      lastCoalesceAt: coalesce ? now : 0,
    };
  }

  const nextUndo =
    history.undoStack.length >= COMPOSER_HISTORY_LIMIT
      ? [...history.undoStack.slice(-(COMPOSER_HISTORY_LIMIT - 1)), entry]
      : [...history.undoStack, entry];

  return {
    undoStack: nextUndo,
    redoStack: [],
    lastCoalesceAt: coalesce ? now : 0,
  };
}

export function stepComposerUndo(
  history: ComposerHistoryState,
  current: Omit<ComposerSnapshot, "timestamp">
): {
  history: ComposerHistoryState;
  restored: ComposerSnapshot | null;
} {
  if (history.undoStack.length === 0) {
    return { history, restored: null };
  }
  const restored = history.undoStack[history.undoStack.length - 1];
  const nextUndo = history.undoStack.slice(0, -1);
  const currentEntry: ComposerSnapshot = {
    text: current.text,
    attachments: [...current.attachments],
    files: [...current.files],
    cursor: current.cursor,
    timestamp: Date.now(),
  };
  const nextRedo =
    history.redoStack.length >= COMPOSER_HISTORY_LIMIT
      ? [...history.redoStack.slice(-(COMPOSER_HISTORY_LIMIT - 1)), currentEntry]
      : [...history.redoStack, currentEntry];

  return {
    history: {
      undoStack: nextUndo,
      redoStack: nextRedo,
      lastCoalesceAt: 0,
    },
    restored,
  };
}

export function stepComposerRedo(
  history: ComposerHistoryState,
  current: Omit<ComposerSnapshot, "timestamp">
): {
  history: ComposerHistoryState;
  restored: ComposerSnapshot | null;
} {
  if (history.redoStack.length === 0) {
    return { history, restored: null };
  }
  const restored = history.redoStack[history.redoStack.length - 1];
  const nextRedo = history.redoStack.slice(0, -1);
  const currentEntry: ComposerSnapshot = {
    text: current.text,
    attachments: [...current.attachments],
    files: [...current.files],
    cursor: current.cursor,
    timestamp: Date.now(),
  };
  const nextUndo =
    history.undoStack.length >= COMPOSER_HISTORY_LIMIT
      ? [...history.undoStack.slice(-(COMPOSER_HISTORY_LIMIT - 1)), currentEntry]
      : [...history.undoStack, currentEntry];

  return {
    history: {
      undoStack: nextUndo,
      redoStack: nextRedo,
      lastCoalesceAt: 0,
    },
    restored,
  };
}
