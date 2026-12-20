/** Adding a sticky by hand, from the Add menu. */

import { PAPER_COLORS } from "../paper";
import { freeSpot } from "./model";
import { placementAvoid } from "./delivery";
import { makeCountdown } from "./countdown";
import { CHECKLIST_STARTER, makeTimer, tableMarkdown, tableStickySize } from "./timer";
import { boardStore } from "./store";
import { onlyJam } from "./jam";

export type NewSticky =
  | { kind: "note" }
  | { kind: "checklist" }
  | { kind: "timer" }
  | { kind: "countdown" }
  | { kind: "jam" }
  | { kind: "table"; cols: number; rows: number };

/**
 * Add a sticky by hand at a free spot (clear of the window glass and page
 * chrome, like the model's): a blank note or a checklist opens for writing; a
 * table lands sized to its grid; a timer lands stopped at 25 minutes; a
 * countdown opens its editor with one blank date. A Board has one Jam sticky:
 * asking for another brings the one there into view.
 */
export function addSticky(what: NewSticky = { kind: "note" }): void {
  const st = boardStore.getState();
  const spot = freeSpot(st.stickies, window.innerWidth, window.innerHeight, { avoid: placementAvoid() });
  const color = PAPER_COLORS[st.stickies.length % PAPER_COLORS.length];
  if (what.kind === "jam") {
    const there = onlyJam(st.stickies);
    if (there) {
      st.notify("There's already a Jam sticky on this Board.");
      document.querySelector<HTMLElement>(`[data-sticky-id="${there.id}"]`)?.focus();
      return;
    }
    st.add({ ...spot, kind: "jam", color: "lavender", w: 360, h: 250, rotation: 0 });
    return;
  }
  if (what.kind === "timer") {
    st.add({ ...spot, kind: "timer", color: "sky", timer: makeTimer(), h: 190 });
    return;
  }
  if (what.kind === "countdown") {
    const r = st.add({ ...spot, kind: "countdown", color: "blush", countdown: makeCountdown(), w: 270, h: 220 });
    if (r.ok) st.setEditing(r.id);
    return;
  }
  if (what.kind === "table") {
    st.add({ ...spot, color, text: tableMarkdown(what.cols, what.rows), ...tableStickySize(what.cols, what.rows) });
    return;
  }
  const r = st.add({ ...spot, color, text: what.kind === "checklist" ? CHECKLIST_STARTER : "" });
  if (r.ok) st.setEditing(r.id);
}
