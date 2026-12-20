"use client";

/**
 * What the notes pinned under the top bar (Share, the Tip jar) have in common:
 * the folded tab, the ink and quiet buttons, the fold button, and folding away
 * on a click elsewhere or Escape. They aren't Board stickies: they can't be
 * dragged, they're drawn above the Board, and they're marked hard keep-clear.
 */

import { useEffect, useRef, type RefObject } from "react";
import { PHONE } from "./media";

/** A phone has no room for an open note beside its neighbours: they step aside until it folds. */
export const PINNED_CSS = `
@media ${PHONE} {
  .pinned-notes:has(> section) > :not(section) { visibility: hidden; }
}
`;

export const PINNED_INK =
  "flex w-full items-center justify-center rounded-md bg-stone-900/85 px-3 py-1.5 text-xs font-semibold text-amber-50 hover:bg-stone-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600 pointer-coarse:min-h-11";
export const PINNED_QUIET =
  "rounded px-0.5 text-xs underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600 pointer-coarse:min-h-11";
/** The folded tab: a scrap of paper with one word on it. `relative`, so its curl shadows size to the tab, not the row. */
export const PINNED_TAB =
  "pointer-events-auto sticky-paper relative px-3 pb-2 pt-3 text-[13px] font-semibold text-stone-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-200 pointer-coarse:min-h-11";
/** The unfolded note. */
export const PINNED_NOTE = "pointer-events-auto sticky-paper relative w-[232px] px-4 pb-4 pt-5 text-stone-900";

/** Open, a note stays until a click outside it or Escape: no timer folds it while you're reading. */
export function useFoldAway(open: boolean, note: RefObject<HTMLElement | null>, close: (focusTab: boolean) => void) {
  // The latest close, so the listeners follow only `open`.
  const fold = useRef(close);
  useEffect(() => {
    fold.current = close;
  });
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!note.current?.contains(e.target as Node)) fold.current(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      fold.current(true);
    };
    window.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, note]);
}

/** The minus in the note's corner that folds it back to its tab. */
export function FoldButton({ label, onFold }: { label: string; onFold: () => void }) {
  return (
    <button
      onClick={onFold}
      aria-label={label}
      aria-expanded
      className="absolute right-1.5 top-1.5 grid h-7 w-7 place-items-center rounded opacity-60 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600 pointer-coarse:h-11 pointer-coarse:w-11"
    >
      <svg aria-hidden width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
        <path d="M2.5 6h7" />
      </svg>
    </button>
  );
}
