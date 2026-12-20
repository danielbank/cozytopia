/** Adding a sticky by hand, from the Add menu. */

import { PAPER_COLORS } from "../paper";
import { freeSpot } from "./model";
import { placementAvoid } from "./delivery";
import { makeCountdown } from "./countdown";
import { CHECKLIST_STARTER, makeTimer, tableMarkdown, tableStickySize } from "./timer";
import { boardStore } from "./store";

export type NewSticky =
  { kind: "note" } | { kind: "checklist" } | { kind: "timer" } | { kind: "countdown" } | { kind: "table"; cols: number; rows: number };

/**
 * Add a sticky by hand at a free spot (clear of the window glass and page
 * chrome, like the model's): a blank note or a checklist opens for writing; a
 * table lands sized to its grid; a timer lands stopped at 25 minutes; a
 * countdown opens its editor with one blank date.
 */
export function addSticky(what: NewSticky = { kind: "note" }): void {
  const st = boardStore.getState();
  const spot = freeSpot(st.stickies, window.innerWidth, window.innerHeight, { avoid: placementAvoid() });
  const color = PAPER_COLORS[st.stickies.length % PAPER_COLORS.length];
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
