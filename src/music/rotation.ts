/**
 * The radio's rotation: which Standard the band plays next.
 *
 * The room's chosen song (the anchor) sets the style: the songs that follow
 * share its feel (a ballad stays on ballads and slow swing) and suit the
 * room's tempo. A moody room (a minor anchor) keeps to minor Standards when
 * there are enough; otherwise major Standards come up twice as often as
 * minor ones. No song repeats until the whole list has played. Pure and seeded.
 */

import { STANDARDS, type Feel, type Standard } from "./standards";

/** Feels that sit well after each other on the same radio. */
const NEIGHBOURS: Record<Feel, readonly Feel[]> = {
  ballad: ["ballad", "swing"],
  swing: ["swing", "blues"],
  blues: ["blues", "swing"],
  bossa: ["bossa"],
  modal: ["modal", "swing"],
};

/** How far outside a Standard's comfortable range the room's tempo may sit. */
const TEMPO_SLACK = 6;
/** A pool smaller than this is widened (mood first, then tempo). */
const MIN_POOL = 3;

const fitsTempo = (s: Standard, bpm: number) => bpm >= s.tempo[0] - TEMPO_SLACK && bpm <= s.tempo[1] + TEMPO_SLACK;

/** The songs that fit a room anchored on `anchor` at `bpm`, the anchor included. */
function rotationPool(anchor: Standard, bpm: number, all: readonly Standard[] = STANDARDS): Standard[] {
  const feels = NEIGHBOURS[anchor.feel];
  const byFeel = all.filter((s) => feels.includes(s.feel));
  const tiers = [
    ...(moody(anchor) ? [byFeel.filter((s) => s.mood === anchor.mood && fitsTempo(s, bpm))] : []),
    byFeel.filter((s) => fitsTempo(s, bpm)),
    byFeel,
  ];
  const pool = tiers.find((t) => t.filter((s) => s.id !== anchor.id).length >= MIN_POOL - 1) ?? byFeel;
  const withAnchor = pool.some((s) => s.id === anchor.id) ? pool : [anchor, ...pool];
  // A feel with almost no songs borrows from the whole repertoire.
  return withAnchor.length >= 2 ? withAnchor : [...all];
}

/** A room anchored on a minor Standard is moody, and stays that way. */
const moody = (anchor: Standard) => anchor.mood === "minor";

/**
 * How often a Standard comes up: in a room that isn't moody, major twice as
 * often as minor; in a moody one (should its pool need major Standards to
 * fill it), minor twice as often.
 */
export const MOOD_WEIGHT = 2;
export const moodWeight = (s: Standard, moodyRoom: boolean) => (s.mood === (moodyRoom ? "minor" : "major") ? MOOD_WEIGHT : 1);

/** One of `xs`, chosen in proportion to `weight`, from one roll `r` (0–1). */
export function weightedPick<T>(xs: readonly T[], weight: (x: T) => number, r: number): T | undefined {
  const total = xs.reduce((n, x) => n + weight(x), 0);
  let left = r * total;
  for (const x of xs) {
    left -= weight(x);
    if (left < 0) return x;
  }
  return xs[xs.length - 1];
}

export interface Rotation {
  /** The next song after `current`. */
  next(current: string): string;
  pool(): Standard[];
}

export function createRotation(anchor: Standard, bpm: number, rng: () => number): Rotation {
  const pool = rotationPool(anchor, bpm);
  const moodyRoom = moody(anchor);
  const played = new Set<string>([anchor.id]);
  return {
    next(current) {
      played.add(current);
      let fresh = pool.filter((s) => !played.has(s.id));
      if (fresh.length === 0) {
        // The list ran out: start over, but never the same song twice in a row.
        played.clear();
        played.add(current);
        fresh = pool.filter((s) => s.id !== current);
      }
      if (fresh.length === 0) return current;
      const pick = weightedPick(fresh, (s) => moodWeight(s, moodyRoom), rng())!;
      played.add(pick.id);
      return pick.id;
    },
    pool: () => [...pool],
  };
}
