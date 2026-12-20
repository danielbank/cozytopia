/**
 * The Welcome pad's corner curl, as geometry. A fold line `x + y = c` sweeps
 * from a sheet's bottom-right corner (c = w + h, nothing folded) to its
 * top-left (c = 0, all of it folded away). The sheet keeps the part on the
 * near side of the line; the part beyond is drawn reflected back across the
 * line as the flap. Pure, so the shapes are testable.
 */

export type Point = [number, number];

/**
 * Each sticky peels over the first part of its page of scroll, then the next
 * one rests fully in view for the rest, so a small nudge (the browser
 * scrolling a focused field into view) never brings the last flap back.
 */
export const PEEL_SPAN = 0.8;

/** How far the pad's sticky `i` has peeled, 0–1, when scrolled `pages` viewport heights. The last never peels. */
export function peelAmount(pages: number, i: number, count: number): number {
  if (i >= count - 1) return 0;
  return Math.min(1, Math.max(0, (pages - i) / PEEL_SPAN));
}

/** Where the fold line sits for a peel of `t` (0–1) on a w×h sheet. */
export const foldAt = (t: number, w: number, h: number) => (w + h) * (1 - Math.min(1, Math.max(0, t)));

const corners = (w: number, h: number): Point[] => [
  [0, 0],
  [w, 0],
  [w, h],
  [0, h],
];

/** Clip the sheet to one side of the fold line (Sutherland–Hodgman against a single edge). */
function clipSide(w: number, h: number, c: number, keepNear: boolean): Point[] {
  const box = corners(w, h);
  const keep = ([x, y]: Point) => (keepNear ? x + y <= c : x + y > c);
  const out: Point[] = [];
  for (let i = 0; i < box.length; i++) {
    const a = box[i]!;
    const b = box[(i + 1) % box.length]!;
    if (keep(a)) out.push(a);
    if (keep(a) !== keep(b)) {
      const s = (c - a[0] - a[1]) / (b[0] - a[0] + b[1] - a[1]);
      out.push([a[0] + s * (b[0] - a[0]), a[1] + s * (b[1] - a[1])]);
    }
  }
  return out;
}

/** The part of the sheet still flat on the pad. */
export const keptPart = (w: number, h: number, c: number): Point[] => clipSide(w, h, c, true);

/** The folded-back flap: the part beyond the fold, reflected across it. */
export const flapPart = (w: number, h: number, c: number): Point[] => clipSide(w, h, c, false).map(([x, y]) => [c - y, c - x]);

/** Shoelace area, for tests and sanity. */
export function area(pts: readonly Point[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i]!;
    const [x2, y2] = pts[(i + 1) % pts.length]!;
    s += x1 * y2 - x2 * y1;
  }
  return Math.abs(s) / 2;
}

/** A CSS `clip-path` polygon, optionally shifted. An empty shape clips everything away. */
export const clipPath = (pts: readonly Point[], dx = 0, dy = 0): string =>
  pts.length >= 3
    ? `polygon(${pts.map(([x, y]) => `${(x + dx).toFixed(1)}px ${(y + dy).toFixed(1)}px`).join(", ")})`
    : "polygon(0 0, 0 0, 0 0)";
