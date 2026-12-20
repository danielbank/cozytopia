/**
 * The rows of the screen left clear by the page's chrome: everything marked
 * `data-keep-clear` near the top (the bar, the pinned notes) or the bottom
 * (the slip, the Radio). Used to keep a phone's System, and the room's cup
 * and lamp, out from under it.
 */

/** Chrome this far into the screen from an edge counts as that edge's. */
const EDGE = 0.3;

/** The clear rows, in CSS pixels from the top: [top, bottom] (0 and vh when nothing is marked). */
export function chromeBand(vh: number, gap = 0): { top: number; bottom: number } {
  let top = 0,
    bottom = vh;
  if (typeof document === "undefined") return { top, bottom };
  for (const el of document.querySelectorAll<HTMLElement>("[data-keep-clear]")) {
    const r = el.getBoundingClientRect();
    // Skip hidden chrome, and anything that fills the screen (an open recipe sheet).
    if (!r.height || r.height > vh / 2) continue;
    if (r.top < vh * EDGE) top = Math.max(top, r.bottom + gap);
    else if (r.bottom > vh * (1 - EDGE)) bottom = Math.min(bottom, r.top - gap);
  }
  return { top, bottom };
}
