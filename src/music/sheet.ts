/**
 * A Song sheet: everything that makes one Song its own (the Standard, the
 * Hook, the tempo, the swing and the Bounce, and a title if it has one). A
 * Setlist can hand the engine sheets; until then the band writes its own
 * from the Song's seed, around the room's centre.
 *
 * The room's tempo, swing and Bounce are a centre that Songs vary around:
 * tempo within ±8 bpm (and inside 70–92), Bounce within ±1, swing a touch
 * either side. The swing style is mostly the room's, sometimes the other.
 * Moving the room's centre moves the playing Song with it (`followRoom`).
 * Pure and seeded.
 */

import { MAX_BOUNCE, SWING_STYLES, type SwingStyle } from "./groove";
import type { Motif } from "./motif";

export interface SongSheet {
  /** The Standard's id. */
  standard: string;
  /** The Motif the Hook states exactly as written. */
  hook: Motif;
  /** Beats per minute. */
  tempo: number;
  swingStyle: SwingStyle;
  /** Where the offbeat lands (0.54 near-straight … 0.67 triplet). */
  swing: number;
  /** 0 straight-ahead … 5 bounciest. */
  bounce: number;
  title?: string;
}

/** The room's centre the Songs vary around. */
export interface RoomCentre {
  bpm: number;
  swing: number;
  swingStyle: SwingStyle;
  bounce: number;
}

/** Song tempos stay in this band, whatever the room's centre. */
export const SONG_TEMPO = [70, 92] as const;
/** How far a Song's tempo may sit from the room's. */
export const TEMPO_SPREAD = 8;
/** How far a Song's Bounce may sit from the room's. */
export const BOUNCE_SPREAD = 1;
/** How far a Song's swing may sit from the room's. */
export const SWING_SPREAD = 0.02;
/** About one Song in this many plays the other swing style. */
const OTHER_STYLE_EVERY = 4;

const SWING_RANGE = [0.54, 2 / 3] as const;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/**
 * The tempos a Song may take around a room at `bpm`: ±8 inside 70–92. A room
 * set outside that band (a ballad's 60, say) plays its own tempo, since that
 * was asked for.
 */
export function tempoRange(bpm: number): [number, number] {
  if (bpm < SONG_TEMPO[0] || bpm > SONG_TEMPO[1]) return [bpm, bpm];
  return [Math.max(SONG_TEMPO[0], bpm - TEMPO_SPREAD), Math.min(SONG_TEMPO[1], bpm + TEMPO_SPREAD)];
}

export const bounceRange = (bounce: number): [number, number] => {
  const b = clamp(Math.round(bounce), 0, MAX_BOUNCE);
  return [Math.max(0, b - BOUNCE_SPREAD), Math.min(MAX_BOUNCE, b + BOUNCE_SPREAD)];
};

export const swingRange = (swing: number): [number, number] => [
  clamp(swing - SWING_SPREAD, SWING_RANGE[0], SWING_RANGE[1]),
  clamp(swing + SWING_SPREAD, SWING_RANGE[0], SWING_RANGE[1]),
];

const otherStyle = (s: SwingStyle): SwingStyle => SWING_STYLES.find((x) => x !== s) ?? s;

/**
 * The band's own sheet for a Song of `standard`, from its seed's `rng`,
 * around the room's `centre`. `hook` is the room's Motif if it has one;
 * otherwise the caller rolls a fresh one per Song.
 */
export function songSheet(standard: string, centre: RoomCentre, hook: Motif, rng: () => number): SongSheet {
  const [tLo, tHi] = tempoRange(centre.bpm);
  const [bLo, bHi] = bounceRange(centre.bounce);
  const [sLo, sHi] = swingRange(centre.swing);
  // Leaning to the centre: the mean of two rolls.
  const near = () => (rng() + rng()) / 2;
  return {
    standard,
    hook,
    tempo: Math.round(tLo + near() * (tHi - tLo)),
    bounce: clamp(Math.round(bLo - 0.5 + near() * (bHi - bLo + 1)), bLo, bHi),
    swing: sLo + near() * (sHi - sLo),
    swingStyle: rng() < 1 / OTHER_STYLE_EVERY ? otherStyle(centre.swingStyle) : centre.swingStyle,
  };
}

/**
 * The room's centre moved (a slider): the Song keeps where it sat relative
 * to the old centre, inside the new one's ranges. A new swing style is
 * taken as asked.
 */
export function followRoom(sheet: SongSheet, prev: RoomCentre, next: RoomCentre): SongSheet {
  const [tLo, tHi] = tempoRange(next.bpm);
  const [bLo, bHi] = bounceRange(next.bounce);
  const [sLo, sHi] = swingRange(next.swing);
  return {
    ...sheet,
    tempo: next.bpm === prev.bpm ? sheet.tempo : clamp(Math.round(sheet.tempo + next.bpm - prev.bpm), tLo, tHi),
    bounce: next.bounce === prev.bounce ? sheet.bounce : clamp(sheet.bounce + Math.round(next.bounce) - Math.round(prev.bounce), bLo, bHi),
    swing: next.swing === prev.swing ? sheet.swing : clamp(sheet.swing + next.swing - prev.swing, sLo, sHi),
    swingStyle: next.swingStyle === prev.swingStyle ? sheet.swingStyle : next.swingStyle,
  };
}

/** A fresh seed for a Song, from the band's own dice. */
export const songSeed = (rng: () => number) => Math.floor(rng() * 0x7fffffff);

/**
 * The Segue's tempo glide: over the bridge bar (one bar at the tempo it
 * starts from), to the next Song's tempo.
 */
export function bridgeGlide(bpm: number, next: Pick<SongSheet, "tempo">): { to: number; seconds: number } {
  return { to: next.tempo, seconds: (4 * 60) / bpm };
}
