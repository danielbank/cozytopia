/**
 * Two fingers on a sticky: spread or squeeze to resize (keeping its
 * proportions), twist to rotate (with the usual right-angle snap), and the
 * sticky follows the point between the fingers. Pure, so it's testable.
 */
import { MAX_SIZE, MIN_SIZE, clamp, normalizeAngle, snapAngle } from "./model";

export type Pt = { x: number; y: number };

/** Where the two fingers and the sticky were when the second finger landed. `x0`/`y0` are in % of the Board. */
export type PinchStart = { a: Pt; b: Pt; w0: number; h0: number; r0: number; x0: number; y0: number };

/**
 * The sticky's size, rotation and place for fingers now at `a` and `b`, on a
 * Board of `board` px drawn at `scale` (sizes are stored unscaled; see `useBoardScale`), no side over `max`.
 */
export function pinchFrame(s: PinchStart, a: Pt, b: Pt, board: { width: number; height: number }, scale = 1, max = MAX_SIZE) {
  const d0 = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) || 1;
  const d = Math.hypot(b.x - a.x, b.y - a.y);
  // One scale for both sides keeps the proportions; stop where either side hits a limit.
  const k = clamp(d / d0, Math.max(MIN_SIZE / s.w0, MIN_SIZE / s.h0), Math.min(max / s.w0, max / s.h0));
  const w = Math.round(s.w0 * k);
  const h = Math.round(s.h0 * k);

  const deg = (p: Pt, q: Pt) => (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI;
  const { angle, snapped } = snapAngle(s.r0 + normalizeAngle(deg(a, b) - deg(s.a, s.b)));

  // Grow from the middle, and follow the point between the fingers.
  const mx = (a.x + b.x) / 2 - (s.a.x + s.b.x) / 2;
  const my = (a.y + b.y) / 2 - (s.a.y + s.b.y) / 2;
  const x = s.x0 + ((mx - ((w - s.w0) * scale) / 2) / board.width) * 100;
  const y = s.y0 + ((my - ((h - s.h0) * scale) / 2) / board.height) * 100;
  return { w, h, rotation: angle, snapped, x, y };
}
