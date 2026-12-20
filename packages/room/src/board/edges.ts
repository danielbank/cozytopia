/**
 * Resizing a sticky from its edges: the left and right sides change its width,
 * the bottom its height, and the bottom corners both. The opposite side stays
 * where it is, even on a tilted sticky. (The top is for dragging: the label and
 * handles live there.) Pure, so it's testable.
 */
import { MAX_SIZE, MIN_SIZE, clamp } from "./model";

/** Which way an edge grows: -1 the left side, 1 the right; 1 the bottom. */
export type Edge = { ex: -1 | 0 | 1; ey: 0 | 1 };

/**
 * The edge under a point in the sticky's own (unrotated) frame, `x`/`y` from its
 * top-left, on a sticky drawn `w` × `h` px; null away from every edge. A point
 * just outside the paper counts too (the Board gives a Selected sticky a little
 * reach around it). Corners reach a little further than the sides.
 */
export function edgeAt(x: number, y: number, w: number, h: number, band: number): Edge | null {
  const corner = band * 1.6;
  if (y > h - corner && x < corner) return { ex: -1, ey: 1 };
  if (y > h - corner && x > w - corner) return { ex: 1, ey: 1 };
  if (y > h - band) return { ex: 0, ey: 1 };
  // The sides start below the top band, which drags (on a small sticky, a smaller share of it).
  if (y < Math.min(band * 2, h * 0.3)) return null;
  if (x < band) return { ex: -1, ey: 0 };
  if (x > w - band) return { ex: 1, ey: 0 };
  return null;
}

/** Where a resize started: the sticky's place (% of the Board) and stored size, its tilt, and the edge. */
export type EdgeStart = Edge & { x0: number; y0: number; w0: number; h0: number; angle: number };

/**
 * The sticky's place and stored size after the pointer moved `dx`, `dy` screen
 * px, on a Board of `board` px drawn at `scale`, no side over `max`. The far side stays put.
 */
export function edgeResize(s: EdgeStart, dx: number, dy: number, board: { width: number; height: number }, scale = 1, max = MAX_SIZE) {
  const a = (s.angle * Math.PI) / 180;
  const cos = Math.cos(a),
    sin = Math.sin(a);
  // The move in the sticky's own frame.
  const lx = dx * cos + dy * sin;
  const ly = -dx * sin + dy * cos;
  const w = s.ex ? Math.round(clamp(s.w0 + (s.ex * lx) / scale, MIN_SIZE, max)) : s.w0;
  const h = s.ey ? Math.round(clamp(s.h0 + (s.ey * ly) / scale, MIN_SIZE, max)) : s.h0;
  // The centre moves half the growth, toward the edge you pulled (turned with the sticky).
  const gx = (s.ex * (w - s.w0) * scale) / 2,
    gy = (s.ey * (h - s.h0) * scale) / 2;
  const cx = (s.x0 / 100) * board.width + (s.w0 * scale) / 2 + gx * cos - gy * sin;
  const cy = (s.y0 / 100) * board.height + (s.h0 * scale) / 2 + gx * sin + gy * cos;
  return { w, h, x: ((cx - (w * scale) / 2) / board.width) * 100, y: ((cy - (h * scale) / 2) / board.height) * 100 };
}
