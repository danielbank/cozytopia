/**
 * The room's small lights and its night, as pure functions of the hour (and
 * a few levels), so the Room canvas only draws and everything it decides is
 * unit-tested.
 *
 * - `darknessAt`: how dark it is outside, 0 by day, 1 at night.
 * - `roomDarkAt`: how much the room itself darkens (lit lamps carve it back).
 * - `viewGradeAt`: the view through the glass, graded on its own (a multiply
 *   and a sky gradient), so a night room looks like night outside too.
 * - `steamLook`: how strongly and how fast a cup steams in this light.
 */

export type Rgb = [number, number, number];

const wrap = (hour: number) => ((hour % 24) + 24) % 24;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (x: number) => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};

/** How dark it is outside: 0 from 7:30 to 17:00, 1 from 21:00 to 4:30, smooth dusk and dawn between. */
export function darknessAt(hour: number): number {
  const h = wrap(hour);
  if (!Number.isFinite(h)) return 0;
  if (h >= 7.5 && h <= 17) return 0;
  if (h > 17 && h < 21) return smooth((h - 17) / 4);
  if (h >= 21 || h <= 4.5) return 1;
  return 1 - smooth((h - 4.5) / 3);
}

/** Deepest the room gets at night (before lamps light it back up). */
const ROOM_DARK_MAX = 0.48;

/** How much the room darkens (a dark blue laid over everything but the glass). */
export function roomDarkAt(hour: number): number {
  return ROOM_DARK_MAX * darknessAt(hour);
}

export interface ViewGrade {
  /** Multiplied over the view. */
  mult: Rgb;
  multA: number;
  /** A sky gradient laid over the view, top to horizon. */
  top: Rgb;
  topA: number;
  bottom: Rgb;
  bottomA: number;
}

const NIGHT: ViewGrade = { mult: [44, 58, 98], multA: 0.62, top: [10, 16, 34], topA: 0.55, bottom: [36, 48, 82], bottomA: 0.3 };
const CLEAR: ViewGrade = { mult: [255, 255, 255], multA: 0, top: [255, 255, 255], topA: 0, bottom: [255, 255, 255], bottomA: 0 };

/** The view's grade through the day: night blue, a rosy dawn, nothing by day, golden hour, blue hour. */
const VIEW_KEYS: { h: number; g: ViewGrade }[] = [
  { h: 0, g: NIGHT },
  { h: 4.5, g: NIGHT },
  { h: 6, g: { mult: [190, 168, 190], multA: 0.32, top: [80, 92, 140], topA: 0.25, bottom: [255, 190, 160], bottomA: 0.22 } },
  { h: 7.5, g: CLEAR },
  { h: 16.5, g: CLEAR },
  { h: 18, g: { mult: [245, 178, 118], multA: 0.28, top: [148, 122, 168], topA: 0.18, bottom: [255, 176, 98], bottomA: 0.24 } },
  { h: 19.5, g: { mult: [84, 112, 166], multA: 0.48, top: [34, 52, 98], topA: 0.42, bottom: [92, 114, 162], bottomA: 0.26 } },
  { h: 21, g: NIGHT },
  { h: 24, g: NIGHT },
];

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

export function viewGradeAt(hour: number): ViewGrade {
  const h = wrap(hour);
  if (!Number.isFinite(h)) return CLEAR;
  for (let i = 0; i < VIEW_KEYS.length - 1; i++) {
    const a = VIEW_KEYS[i]!, b = VIEW_KEYS[i + 1]!;
    if (h >= a.h && h <= b.h) {
      const t = smooth((h - a.h) / (b.h - a.h || 1));
      return {
        mult: mixRgb(a.g.mult, b.g.mult, t),
        multA: mix(a.g.multA, b.g.multA, t),
        top: mixRgb(a.g.top, b.g.top, t),
        topA: mix(a.g.topA, b.g.topA, t),
        bottom: mixRgb(a.g.bottom, b.g.bottom, t),
        bottomA: mix(a.g.bottomA, b.g.bottomA, t),
      };
    }
  }
  return NIGHT;
}

/**
 * How a cup steams: `alpha` scales the wisps, `speed` how fast they rise.
 * Steam shows best in a dark, cool room; as the room warms toward midday it
 * thins out and rises more lazily.
 */
export function steamLook(level: number, daylight: number): { alpha: number; speed: number } {
  const l = Number.isFinite(level) ? clamp01(level) : 0;
  const d = Number.isFinite(daylight) ? clamp01(daylight) : 0;
  return { alpha: l * (1 - 0.55 * d), speed: 1 - 0.35 * d };
}

/**
 * The colour lit lamps lend to steam and drops: the lamps' colours weighted
 * by their levels, and how much of it to use (0 with every lamp off).
 */
export function lampTint(lamps: readonly { rgb: Rgb; level: number }[]): { rgb: Rgb; amount: number } {
  let sum = 0;
  const acc: Rgb = [0, 0, 0];
  for (const l of lamps) {
    const w = Number.isFinite(l.level) ? clamp01(l.level) : 0;
    sum += w;
    for (let i = 0; i < 3; i++) acc[i] = acc[i]! + l.rgb[i]! * w;
  }
  if (sum <= 0) return { rgb: [255, 255, 255], amount: 0 };
  return { rgb: [acc[0] / sum, acc[1] / sum, acc[2] / sum], amount: clamp01(sum) };
}
