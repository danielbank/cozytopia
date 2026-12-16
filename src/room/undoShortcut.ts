/**
 * ⌘Z (Ctrl+Z): presses the Undo on screen now (a deleted sticky, a room
 * change, a link that changed the Board), the newest when there are several.
 * With no Undo showing it does nothing; in a text field the field's own undo
 * wins. There's no redo: none of those Undos has one.
 */

import { useEffect } from "react";
import { isTyping } from "./keys";

/** The Undo buttons on screen: shown, enabled, marked `data-undo`. */
function visibleUndo(): HTMLButtonElement | null {
  const all = [...document.querySelectorAll<HTMLButtonElement>("button[data-undo]")].filter((b) => !b.disabled && b.getClientRects().length > 0);
  // Later in the page is the newer: a notice or sheet is added after what it sits over.
  return all.at(-1) ?? null;
}

export function useUndoShortcut(): void {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.shiftKey || e.altKey || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z") return;
      if (isTyping(e.target)) return;
      const undo = visibleUndo();
      if (!undo) return;
      e.preventDefault();
      undo.click();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
}
