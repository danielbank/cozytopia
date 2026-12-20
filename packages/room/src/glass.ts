/**
 * Where the window glass is on screen, coarsely, so stickies can be placed
 * clear of it. The Room canvas publishes a small grid sampled from the
 * weather mask; `glassOverlap` maps a screen rectangle through the same
 * frame the canvas drew the Still in (see `framing.ts`).
 */

import { frameStill, type Frame } from "./framing";

export interface GlassMap {
  cols: number;
  rows: number;
  /** Glass fraction per cell (0–1), row-major, in image space. */
  cells: Float32Array;
  /** The image's natural size (for the cover transform). */
  iw: number;
  ih: number;
  /** The glass's horizontal centre, as a fraction of the image width (0.5 with no glass). */
  focusX: number;
}

/** The share of glass in each column of the Still, left to right. */
export function glassColumns(g: GlassMap): Float32Array {
  const out = new Float32Array(g.cols);
  for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++) out[c]! += g.cells[r * g.cols + c]! / g.rows;
  return out;
}

let current: GlassMap | null = null;

export function setGlass(g: GlassMap | null): void {
  current = g;
}

export function getGlass(): GlassMap | null {
  return current;
}

const GRID = 24;

/** Sample a mask canvas (alpha = glass) into a GRID × GRID map. */
export function glassMapFrom(mask: HTMLCanvasElement): GlassMap | null {
  const g = mask.getContext("2d");
  if (!g || !mask.width || !mask.height) return null;
  const { data } = g.getImageData(0, 0, mask.width, mask.height);
  return glassMapFromAlpha((x, y) => data[(y * mask.width + x) * 4 + 3]! / 255, mask.width, mask.height);
}

/** Build a map from any alpha lookup (pure, for tests). */
export function glassMapFromAlpha(alpha: (x: number, y: number) => number, iw: number, ih: number, grid = GRID): GlassMap {
  const cells = new Float32Array(grid * grid);
  let mass = 0,
    moment = 0;
  const step = Math.max(1, Math.floor(Math.min(iw, ih) / (grid * 6)));
  for (let r = 0; r < grid; r++) {
    for (let c = 0; c < grid; c++) {
      const x0 = Math.floor((c / grid) * iw),
        x1 = Math.floor(((c + 1) / grid) * iw);
      const y0 = Math.floor((r / grid) * ih),
        y1 = Math.floor(((r + 1) / grid) * ih);
      let sum = 0,
        n = 0;
      for (let y = y0; y < y1; y += step) {
        for (let x = x0; x < x1; x += step) {
          sum += alpha(x, y);
          n++;
        }
      }
      const v = n ? sum / n : 0;
      cells[r * grid + c] = v;
      mass += v;
      moment += v * ((c + 0.5) / grid);
    }
  }
  return { cols: grid, rows: grid, cells, iw, ih, focusX: mass > 0 ? moment / mass : 0.5 };
}

/**
 * Glass area under a screen rectangle given in % of the viewport, in the
 * same %² units the Board uses for overlap (so 0 = clear of the glass).
 */
export function glassOverlap(
  g: GlassMap,
  rect: { x: number; y: number; w: number; h: number },
  viewW: number,
  viewH: number,
  frame?: Frame | null,
): number {
  const { x: ox, y: oy, w } = frame ?? frameStill(viewW, viewH, g.iw, g.ih, [], g.focusX);
  const sc = w / g.iw;
  // Walk a few sample points across the rectangle.
  const N = 6;
  let glass = 0;
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const sx = ((rect.x + (rect.w * (i + 0.5)) / N) / 100) * viewW;
      const sy = ((rect.y + (rect.h * (j + 0.5)) / N) / 100) * viewH;
      const ix = (sx - ox) / sc,
        iy = (sy - oy) / sc;
      if (ix < 0 || iy < 0 || ix >= g.iw || iy >= g.ih) continue;
      const c = Math.min(g.cols - 1, Math.floor((ix / g.iw) * g.cols));
      const r = Math.min(g.rows - 1, Math.floor((iy / g.ih) * g.rows));
      glass += g.cells[r * g.cols + c]!;
    }
  }
  return (glass / (N * N)) * rect.w * rect.h;
}
