/**
 * Guides: while a straight sticky is dragged or resized, its left, center and
 * right (and top, middle and bottom) snap to the same lines on other straight
 * stickies when within a few pixels, and the lines they share are drawn.
 * Pure, in Board pixels, so it's testable.
 */

/** A sticky's box on the Board, in px. */
export type Box = { l: number; t: number; w: number; h: number };

/** A line to draw: `v` at x = `at` from y `from` to `to`; `h` at y = `at` from x `from` to `to`. */
export type Guide = { axis: "v" | "h"; at: number; from: number; to: number };

/** How close (screen px) two lines must be to snap. */
const SNAP_PX = 6;

const xs = (b: Box) => [b.l, b.l + b.w / 2, b.l + b.w];
const ys = (b: Box) => [b.t, b.t + b.h / 2, b.t + b.h];

/** The smallest shift (within `tol`) that lines one of `mine` up with one of `theirs`, or 0. */
function nearest(mine: number[], theirs: number[], tol: number): number {
  let best = 0;
  let bestAbs = tol + 1e-9;
  for (const m of mine)
    for (const o of theirs) {
      const d = o - m;
      if (Math.abs(d) < bestAbs) {
        best = d;
        bestAbs = Math.abs(d);
      }
    }
  return bestAbs <= tol ? best : 0;
}

/** Every line `box` now shares with the others, each drawn across the stickies that share it. */
export function guidesFor(box: Box, others: readonly Box[], eps = 0.5): Guide[] {
  const out: Guide[] = [];
  for (const x of xs(box)) {
    const hits = others.filter((o) => xs(o).some((ox) => Math.abs(ox - x) <= eps));
    if (hits.length)
      out.push({
        axis: "v",
        at: x,
        from: Math.min(box.t, ...hits.map((o) => o.t)),
        to: Math.max(box.t + box.h, ...hits.map((o) => o.t + o.h)),
      });
  }
  for (const y of ys(box)) {
    const hits = others.filter((o) => ys(o).some((oy) => Math.abs(oy - y) <= eps));
    if (hits.length)
      out.push({
        axis: "h",
        at: y,
        from: Math.min(box.l, ...hits.map((o) => o.l)),
        to: Math.max(box.l + box.w, ...hits.map((o) => o.l + o.w)),
      });
  }
  return out;
}

/** A dragged box, moved to the nearest alignment on each axis (independently). */
export function snapMove(box: Box, others: readonly Box[], tol = SNAP_PX): { box: Box; guides: Guide[] } {
  if (!others.length) return { box, guides: [] };
  const dx = nearest(xs(box), others.flatMap(xs), tol);
  const dy = nearest(ys(box), others.flatMap(ys), tol);
  const next = { ...box, l: box.l + dx, t: box.t + dy };
  return { box: next, guides: guidesFor(next, others) };
}

/**
 * A box being resized from one side (`ex` -1 left, 1 right; `ey` 1 bottom):
 * only the moving side snaps, the far side stays put, and it never goes under `min`.
 */
export function snapResize(
  box: Box,
  edge: { ex: -1 | 0 | 1; ey: 0 | 1 },
  others: readonly Box[],
  min: number,
  tol = SNAP_PX,
): { box: Box; guides: Guide[] } {
  if (!others.length) return { box, guides: [] };
  const next = { ...box };
  if (edge.ex) {
    const side = edge.ex < 0 ? box.l : box.l + box.w;
    const d = nearest([side], others.flatMap(xs), tol);
    if (edge.ex < 0 && box.w - d >= min) {
      next.l = box.l + d;
      next.w = box.w - d;
    } else if (edge.ex > 0 && box.w + d >= min) next.w = box.w + d;
  }
  if (edge.ey) {
    const d = nearest([box.t + box.h], others.flatMap(ys), tol);
    if (box.h + d >= min) next.h = box.h + d;
  }
  // Only the lines the moving sides share are worth drawing.
  const moving = guidesFor(next, others).filter((g) =>
    g.axis === "v"
      ? (edge.ex < 0 && Math.abs(g.at - next.l) < 0.5) || (edge.ex > 0 && Math.abs(g.at - (next.l + next.w)) < 0.5)
      : !!edge.ey && Math.abs(g.at - (next.t + next.h)) < 0.5,
  );
  return { box: next, guides: moving };
}
