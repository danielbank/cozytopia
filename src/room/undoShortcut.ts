/**
 * ⌘Z (Ctrl+Z): presses the Undo on screen now (a deleted sticky, a room
 * change, a link that changed the Board), the newest when there are several.
 * With no Undo showing it does nothing; in a text field the field's own undo
 * wins. There's no redo: none of those Undos has one.
 */

import { useEffect } from "react";
import { isTyping } from "./keys";

/**
 * When each Undo button appeared. Every Undo is mounted when it shows, so the
 * one added last is the newest, wherever it sits in the page (the Board's
 * notice is portaled to the end of body, after Undos that are newer).
 */
const seen = new WeakMap<Element, number>();
let count = 0;

function stamp(root: ParentNode): void {
  if (root instanceof Element && root.matches("button[data-undo]") && !seen.has(root)) seen.set(root, ++count);
  for (const b of root.querySelectorAll("button[data-undo]")) if (!seen.has(b)) seen.set(b, ++count);
}

/** Really on screen: laid out, and neither it nor what holds it hidden or see-through. */
function showing(b: HTMLButtonElement): boolean {
  if (b.disabled || b.getClientRects().length === 0) return false;
  return b.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ?? true;
}

/** The newest Undo button on screen (shown, enabled, marked `data-undo`). */
function visibleUndo(): HTMLButtonElement | null {
  const all = [...document.querySelectorAll<HTMLButtonElement>("button[data-undo]")].filter(showing);
  // Unstamped (none should be) count as oldest, then page order breaks the tie.
  let best: HTMLButtonElement | null = null;
  for (const b of all) if (!best || (seen.get(b) ?? 0) >= (seen.get(best) ?? 0)) best = b;
  return best;
}

/** `on` false (a frozen copy of the room): ⌘Z does nothing here. */
export function useUndoShortcut(on = true): void {
  useEffect(() => {
    if (!on) return;
    stamp(document);
    const mo = new MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes) if (n instanceof Element) stamp(n);
    });
    mo.observe(document.body, { childList: true, subtree: true });
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.shiftKey || e.altKey || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z") return;
      if (isTyping(e.target)) return;
      const undo = visibleUndo();
      if (!undo) return;
      e.preventDefault();
      undo.click();
    };
    window.addEventListener("keydown", key);
    return () => {
      mo.disconnect();
      window.removeEventListener("keydown", key);
    };
  }, [on]);
}
