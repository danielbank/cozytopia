/**
 * Edits to a real Note textarea: write a change as one undoable step, keep the
 * caret in view, and tell when focus is still inside the sticky. Kept apart from
 * NoteEditing.tsx so that file exports only components and hooks (Fast Refresh).
 */

import type { FocusEvent as ReactFocusEvent } from "react";
import { diff, type Doc } from "./markdownEdit";

export const docOf = (t: HTMLTextAreaElement): Doc => ({ text: t.value, a: t.selectionStart, b: t.selectionEnd });

/** Write the change as one undoable edit. False when it wouldn't fit under `max` (nothing changes). */
export function apply(t: HTMLTextAreaElement, next: Doc, max: number): boolean {
  const { start, end, insert } = diff(t.value, next.text);
  if (t.value.length - (end - start) + insert.length > max) return false;
  if (start !== end || insert) {
    if (document.activeElement !== t) t.focus();
    t.setSelectionRange(start, end);
    if (!document.execCommand("insertText", false, insert)) {
      // No insertText here: write it plainly (this one edit can't be undone).
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(t, next.text);
      t.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }
  t.setSelectionRange(next.a, next.b);
  revealCaret(t);
  return true;
}

/**
 * Scroll the textarea so the caret's line shows. Typing does this by itself; a
 * caret moved by code doesn't (a new table row would sit below the fold on a phone).
 * Measured with a hidden copy of the textarea that wraps the same way.
 */
export function revealCaret(t: HTMLTextAreaElement) {
  const cs = getComputedStyle(t);
  const m = document.createElement("div");
  for (const k of [
    "fontFamily",
    "fontSize",
    "fontWeight",
    "lineHeight",
    "letterSpacing",
    "paddingTop",
    "paddingRight",
    "paddingBottom",
    "paddingLeft",
    "borderTopWidth",
    "borderRightWidth",
    "borderBottomWidth",
    "borderLeftWidth",
    "boxSizing",
    "tabSize",
  ] as const)
    m.style[k] = cs[k];
  Object.assign(m.style, {
    position: "absolute",
    visibility: "hidden",
    top: "0",
    left: "-9999px",
    width: `${t.clientWidth}px`,
    whiteSpace: t.wrap === "off" ? "pre" : "pre-wrap",
    overflowWrap: "break-word",
  });
  m.textContent = t.value.slice(0, t.selectionEnd);
  const mark = document.createElement("span");
  mark.textContent = "\u200b";
  m.appendChild(mark);
  document.body.appendChild(m);
  const top = mark.offsetTop;
  const line = mark.offsetHeight || parseFloat(cs.lineHeight) || 16;
  m.remove();
  const pad = parseFloat(cs.paddingBottom) || 0;
  if (top + line > t.scrollTop + t.clientHeight - pad) t.scrollTop = top + line - t.clientHeight + pad + 4;
  else if (top < t.scrollTop) t.scrollTop = Math.max(0, top - 4);
}

/** While the link popover (inside the paper) holds focus, the textarea's blur must not end editing. Focus going to the sticky itself (Escape) does end it. */
export const blurStaysInSticky = (e: ReactFocusEvent) => !!(e.relatedTarget as HTMLElement | null)?.closest(".sticky-paper");
