/**
 * Where the Still sits on screen. Normally it covers the screen, centred. A
 * phone held upright would show only about a quarter of a widescreen room at
 * full height, too little to get a sense of the room, so there the room is
 * zoomed out to `MIN_HEIGHT` of the screen (a little under half its width in
 * view), and the frame is chosen to keep the room's cup, its lamp and a piece
 * of the window in view, and clear of the page's own chrome (the slip, the
 * top bar). The bands that leaves get a blurred copy of the room (drawn by
 * the canvas), mostly under the chrome.
 */

export interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * A span of the Still to keep in view, as fractions of its width: what it
 * would be good to show, and the least that still counts (a lamp's middle,
 * a sliver of window) for when that can't fit. `y` is where a cup or lamp
 * sits down the Still, so it can be kept clear of the chrome.
 */
export interface Span {
  from: number;
  to: number;
  least: readonly [number, number];
  y?: number;
}

/** The screen's rows not covered by chrome, in CSS pixels from the top. */
export interface Band {
  top: number;
  bottom: number;
}

/** A spot in the Still (fractions of its size). */
export interface Spot {
  x: number;
  y: number;
}

let fill = false;

/**
 * Always cover the screen, never zoom out to a band. For a page with no chrome
 * to hide the band under (a Room inside a chat app's tall side pane).
 */
export function fillScreen(): void {
  fill = true;
}

/** How tall the room is on a phone held upright, and the smallest it ever gets, as a share of the screen height. */
export const MIN_HEIGHT = 0.6;

/**
 * Only below this share of the Still's width in view at full height (a phone
 * or tablet held upright) is the room zoomed out and moved for the chrome: a
 * laptop's slight crop doesn't need it.
 */
const NARROW = 0.5;

/** How far either side of its mark a thing reaches, as fractions of the Still's width. */
const CUP_REACH = 0.04;
const LAMP_REACH = 0.07;
/** The least of a cup or lamp to show, either side of its mark. */
const LEAST_REACH = 0.02;
/** How much window to keep when the window is off to one side of the cup and lamp, and the least. */
const GLASS_STRIP = 0.1;
const GLASS_LEAST = 0.03;
/** How far a kept mark stays from the chrome, as a share of the drawn Still's height. */
const CLEARANCE = 0.08;

/**
 * What to keep in view, most important first: the cups, the lamps, then a
 * strip of window (where the weather shows) when the window lies outside them.
 * `glassColumns` is the share of glass in each column of the Still, left to right.
 */
export function keepSpans(cups: readonly Spot[], lamps: readonly Spot[], glassColumns?: ArrayLike<number>): Span[] {
  const clamp = (a: number, b: number): [number, number] => [Math.max(0, a), Math.min(1, b)];
  const reach = ({ x, y }: Spot, r: number): Span => {
    const [from, to] = clamp(x - r, x + r);
    return { from, to, least: clamp(x - LEAST_REACH, x + LEAST_REACH), y };
  };
  const spans = [...cups.map((c) => reach(c, CUP_REACH)), ...lamps.map((l) => reach(l, LAMP_REACH))];
  const strip = glassColumns ? glassStrip(glassColumns, spans) : null;
  return strip ? [...spans, strip] : spans;
}

/** The strip of window nearest the spans, or null when there's no glass or the spans already take some in. */
function glassStrip(columns: ArrayLike<number>, spans: readonly Span[]): Span | null {
  const n = columns.length;
  const glassy = (c: number) => columns[c]! > 0.05;
  const lo = spans.length ? Math.min(...spans.map((s) => s.from)) : 0.5;
  const hi = spans.length ? Math.max(...spans.map((s) => s.to)) : 0.5;
  let best: { c: number; d: number } | null = null;
  for (let c = 0; c < n; c++) {
    if (!glassy(c)) continue;
    const mid = (c + 0.5) / n;
    const d = mid < lo ? lo - mid : mid > hi ? mid - hi : 0;
    if (d === 0) return null;
    if (!best || d < best.d) best = { c, d };
  }
  if (!best) return null;
  // Reach into the window from its edge nearest the spans.
  const left = (best.c + 0.5) / n < lo;
  const edge = left ? (best.c + 1) / n : best.c / n;
  const strip = (r: number): [number, number] => (left ? [Math.max(0, edge - r), edge] : [edge, Math.min(1, edge + r)]);
  const [from, to] = strip(GLASS_STRIP);
  return { from, to, least: strip(GLASS_LEAST) };
}

/**
 * Place an iw × ih Still on a W × H screen. With nothing to keep it is plain
 * cover, centred on `focusX` (a fraction of the width) where the sides are
 * cut. `clear` is the band the chrome leaves; on a narrow screen the kept cups
 * and lamps are kept inside it.
 */
export function frameStill(W: number, H: number, iw: number, ih: number, keep: readonly Span[] = [], focusX = 0.5, clear?: Band): Frame {
  const cover = Math.max(W / iw, H / ih);
  if (fill) {
    // No chrome to tuck a band under: always cover, leaning to keep what fits in view.
    const w = iw * cover, h = ih * cover, shown = W / w;
    const { min, max, lean } = place(keep, shown);
    const left = Math.min(max, Math.max(min, lean ?? focusX - shown / 2));
    return { x: 0 - left * w, y: (H - h) / 2, w, h };
  }
  const narrow = W / (iw * cover) < NARROW;
  // The most a room may shrink is to MIN_HEIGHT, and never so far its sides
  // show. Upright, it always shrinks that far, to show more of the room;
  // otherwise only as far as the spans that can fit at all need.
  const smallest = Math.min(cover, Math.max((MIN_HEIGHT * H) / ih, W / iw));
  const fits = place(keep, W / (iw * smallest)).kept;
  let sc = narrow ? smallest : cover;
  if (!narrow && fits.length) {
    const need = Math.max(...fits.map((s) => s.to)) - Math.min(...fits.map((s) => s.from));
    if (need > W / (iw * cover)) sc = Math.max(smallest, W / (iw * need));
  }
  // Then, if the chrome would hide a kept cup or lamp, shrink a little more
  // until none is hidden; when no size clears them all, clear the first (a cup).
  let ys = narrow && clear ? fits.flatMap((s) => (s.y === undefined ? [] : [s.y])) : [];
  if (ys.length && rise(ys, ih * sc, H, clear!) === null) {
    const found = [ys, ys.slice(0, 1)].map((set) => ({ set, s: shrinkToClear(set, sc, smallest, ih, H, clear!) })).find((f) => f.s !== null);
    if (found) {
      sc = found.s!;
      ys = found.set;
    } else ys = [];
  }
  const w = iw * sc, h = ih * sc;
  const shown = W / w;
  const { min, max, lean } = place(keep, shown);
  const left = Math.min(max, Math.max(min, lean ?? focusX - shown / 2));
  // Zoomed out on a narrow screen: the spare height goes under the bottom
  // chrome first (the Radio, the slip), so little or none shows as a band.
  const prefer = narrow && clear && h < H ? Math.max(0, H - h - Math.max(0, H - clear.bottom)) : (H - h) / 2;
  const y = (ys.length ? rise(ys, h, H, clear!, prefer) : null) ?? prefer;
  return { x: 0 - left * w, y, w, h };
}

/** The largest scale from `from` down to `to` at which marks at heights `ys` clear the chrome, or null. */
function shrinkToClear(ys: readonly number[], from: number, to: number, ih: number, H: number, clear: Band): number | null {
  const steps = 24;
  for (let i = 1; i <= steps; i++) {
    const s = from - ((from - to) * i) / steps;
    if (rise(ys, ih * s, H, clear) !== null) return s;
  }
  return null;
}

/**
 * The top for a Still h tall that keeps marks at heights `ys` (fractions)
 * inside the clear band, nearest to `prefer` (centred unless given), or null
 * when none does. It never opens a gap the Still could have covered.
 */
function rise(ys: readonly number[], h: number, H: number, clear: Band, prefer = (H - h) / 2): number | null {
  let lo = Math.min(0, H - h), hi = Math.max(0, H - h);
  const pad = CLEARANCE * h;
  for (const y of ys) {
    lo = Math.max(lo, clear.top + pad - y * h);
    hi = Math.min(hi, clear.bottom - pad - y * h);
  }
  if (lo > hi + 1e-9) return null;
  return Math.min(hi, Math.max(lo, prefer));
}

/**
 * Where the left edge of the view may go (as fractions of the Still's width)
 * to keep spans in view, `shown` wide. First the least of each span, in order
 * of importance, while they fit together, leaning toward the first that
 * doesn't; then each kept span widened to all of it where that still fits.
 * `kept` is what was fitted, as it was fitted.
 */
function place(keep: readonly Span[], shown: number) {
  let min = 0, max = Math.max(0, 1 - shown);
  let lean: number | null = null;
  // Narrow [min, max] to keep [a, b] in view, if it can be.
  const fit = ([a, b]: readonly [number, number]) => {
    const lo = Math.max(min, b - shown), hi = Math.min(max, a);
    // (A hair of slack: zoomed to fit exactly, rounding can leave lo a whisker past hi.)
    if (lo > hi + 1e-9) return false;
    min = Math.min(lo, hi);
    max = hi;
    return true;
  };
  const fitted: Span[] = [];
  for (const span of keep) {
    if (fit(span.least)) fitted.push(span);
    else lean ??= span.least[1] - shown > max ? max : min;
  }
  const kept = fitted.map((span): Span => (fit([span.from, span.to]) ? span : { ...span, from: span.least[0], to: span.least[1] }));
  return { min, max, lean, kept };
}
