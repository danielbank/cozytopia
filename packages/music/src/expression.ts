/**
 * How the expressive controls map onto the band: feel, intensity and its
 * shape through a Song's Sections, and the room's sound. Pure numbers, no Tone.js.
 *
 * Every control is 0–1. Defaults (see `EXPRESSION_DEFAULTS`) sound like the
 * band did before the controls existed.
 */

import type { PartName } from "./engine";

export const EXPRESSION_DEFAULTS = {
  /** 0 near-straight eighths … 1 lazy triplet swing. */
  swing: 0.6,
  /** 0 on the beat … 1 the players a little behind the drums. */
  laidBack: 0.2,
  /** 0 hushed … 1 cooking. */
  intensity: 0.5,
  /** Hold the intensity flat instead of following each Song's Sections. */
  steady: false,
  /** The Lead: 0 sparse … 1 chatty. */
  leadTalk: 0.5,
  /** The Lead: 0 close to the tune … 1 wandering. */
  leadRoam: 0.3,
  /** 0 dry … 1 roomy. */
  room: 0.5,
  /** Tape wobble, 0–1. */
  wobble: 0.3,
  /** 0 lively … 1 deep focus: how often something new happens in the band. */
  focus: 0.7,
} as const;

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** Where the Focus dial's named points sit: the band before Focus existed plays like 0.2. */
const FOCUS_POINTS = { lively: 0, today: 0.2, focused: EXPRESSION_DEFAULTS.focus, deep: 1 } as const;

/**
 * A rate along the Focus dial, given its value at each named point and
 * straight lines between them. `today` is how the band played before Focus,
 * so turning the dial down to 0.2 brings the old band back.
 */
export function byFocus(focus: number, at: { lively: number; today: number; focused: number; deep: number }): number {
  const f = clamp01(focus);
  const P = FOCUS_POINTS;
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  if (f <= P.today) return lerp(at.lively, at.today, f / P.today);
  if (f <= P.focused) return lerp(at.today, at.focused, (f - P.today) / (P.focused - P.today));
  return lerp(at.focused, at.deep, (f - P.focused) / (P.deep - P.focused));
}

/** How far the dial sits past today's band, towards deep focus: 0 at today or livelier, 1 at deep. */
export const calmness = (focus: number) => byFocus(focus, { lively: 0, today: 0, focused: 0.625, deep: 1 });

/**
 * Whether the drums fill this bar. `forced` (the bar before an A or A′
 * Section, where the Hook comes back) always fills. Other eight-bar ends and
 * four-bar phrase ends fill by chance, rarer towards focus: before Focus,
 * every eight-bar end and half the four-bar ends filled.
 */
export function drumFill(songBar: number, forced: boolean, focus: number, r: number): boolean {
  if (forced) return true;
  if ((songBar + 1) % 8 === 0) return r < byFocus(focus, { lively: 1, today: 1, focused: 0.25, deep: 0.1 });
  if ((songBar + 1) % 4 === 0) return r < byFocus(focus, { lively: 0.6, today: 0.5, focused: 0, deep: 0 });
  return false;
}

/** How far each Song builds and settles (1 = as before Focus). */
export const buildDepth = (focus: number) => byFocus(focus, { lively: 1.1, today: 1, focused: 0.6, deep: 0.35 });
/** Scales the Lead's runs into the Hook at the end of a B Section. */
export const turnaroundScale = (focus: number) => byFocus(focus, { lively: 1.2, today: 1, focused: 0.45, deep: 0.2 });
/** Scales the keys' top-voice fills when the Lead rests. */
export const keysFillScale = (focus: number) => byFocus(focus, { lively: 1.1, today: 1, focused: 0.5, deep: 0.3 });

/**
 * The band's intensity in a Section's bar, around the `level` set: `lift` is
 * the Section's own offset (see `sectionLift`); `steady` holds it at the
 * level; `depth` (from Focus) scales how far it moves.
 */
export function sectionIntensity(level: number, lift: number, steady: boolean, depth = 1): number {
  const l = clamp01(level);
  if (steady) return l;
  return clamp01(l + lift * Math.max(0, depth));
}

/** The mix's level for an intensity, in dB around today's (0 at 0.5). */
export function busLevelDb(energy: number): number {
  const d = clamp01(energy) - 0.5;
  // Hushed drops further than cooking lifts: the limiter is close above.
  return d < 0 ? d * 10 : d * 5;
}

/** The offbeat eighth at Feel 0: a touch late, so "straight" still breathes. */
const NEAR_STRAIGHT = 0.54;

/** Feel 0–1 → where the offbeat eighth lands in the beat (0.54 near-straight … 0.67 triplet). */
export function swingRatio(feel: number): number {
  return NEAR_STRAIGHT + clamp01(feel) * (2 / 3 - NEAR_STRAIGHT);
}

const BEHIND_MS: Record<PartName, number> = { drums: 0, bass: 14, keys: 26, lead: 40 };

/** How far behind the drums each player sits when laid back. */
export function laidBackMs(part: PartName, amount: number): number {
  return BEHIND_MS[part] * clamp01(amount);
}

/** Room 0–1 → the reverb return level: nearly dry at 0, today's room at 0.5, roomy at 1. */
export function roomReturnDb(room: number): number {
  const r = clamp01(room);
  return r <= 0.5 ? -24 + r * 36 : -6 + (r - 0.5) * 10;
}

/**
 * Tape wobble 0–1 → vibrato depths: a slow wow on the whole mix (about 0.3%
 * of pitch at the default, 0.3), extra wow on the keys only past the
 * default, and a faint fast flutter on the mix from just above 0, too small
 * to hear as pitch, the way real tape always has a little.
 */
export function wobbleDepths(wobble: number): { keys: number; mix: number; flutter: number } {
  const w = clamp01(wobble);
  const d = EXPRESSION_DEFAULTS.wobble;
  const past = Math.max(0, w - d) / (1 - d);
  return {
    keys: past * 0.3,
    mix: w <= d ? (0.2 * w) / d : 0.2 + past * 0.25,
    flutter: w === 0 ? 0 : 0.002 + w * 0.012,
  };
}

/**
 * Wow rates, in Hz. Each wow's rate itself drifts slowly between `min` and
 * `max` at `drift`, and the drift rates share no common cycle, so the
 * wobble never audibly repeats. Flutter sits at a fixed capstan-like rate.
 */
export const WOW = {
  keys: { min: 0.3, max: 0.62, drift: 0.053 },
  mix: { min: 0.33, max: 0.8, drift: 0.077 },
  flutter: 7.3,
} as const;
