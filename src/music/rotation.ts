/**
 * The radio's rotation: which Standard the band plays next, and how long it
 * plays each one.
 *
 * The room's chosen song (the anchor) sets the style: the songs that follow
 * share its feel (a ballad stays on ballads and slow swing), suit the room's
 * tempo and, when there are enough, its mood. No song repeats until the whole
 * list has played. Pure and seeded.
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
    byFeel.filter((s) => s.mood === anchor.mood && fitsTempo(s, bpm)),
    byFeel.filter((s) => fitsTempo(s, bpm)),
    byFeel,
  ];
  const pool = tiers.find((t) => t.filter((s) => s.id !== anchor.id).length >= MIN_POOL - 1) ?? byFeel;
  const withAnchor = pool.some((s) => s.id === anchor.id) ? pool : [anchor, ...pool];
  // A feel with almost no songs borrows from the whole repertoire.
  return withAnchor.length >= 2 ? withAnchor : [...all];
}

export interface Rotation {
  /** The next song after `current`. */
  next(current: string): string;
  pool(): Standard[];
}

export function createRotation(anchor: Standard, bpm: number, rng: () => number): Rotation {
  const pool = rotationPool(anchor, bpm);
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
      const pick = fresh[Math.floor(rng() * fresh.length)]!;
      played.add(pick.id);
      return pick.id;
    },
    pool: () => [...pool],
  };
}

/** Seconds one Chorus of `s` lasts at `bpm` (4/4). */
const chorusSeconds = (s: Standard, bpm: number) => (s.bars.length * 4 * 60) / bpm;

/**
 * How many Choruses make a song on the radio: about two and a half to three
 * and a half minutes, rounded to whole Choruses, at least one.
 */
export function songChoruses(s: Standard, bpm: number, rng: () => number): number {
  const target = 150 + rng() * 60;
  return Math.max(1, Math.round(target / chorusSeconds(s, bpm)));
}
