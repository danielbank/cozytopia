/**
 * One Song on the radio, bar by bar: its Choruses, then done (the engine
 * moves to the next Song).
 *
 * When the Song simply runs its course, it Segues: one bridge bar, then the
 * next Song, with the band still playing. "Next song" (a skip, "end", or a
 * new Song asked for) lets the band finish the phrase it's in, then play the
 * full ending: a short gentle landing on the tonic. "Stay on this song" keeps it going round.
 * Moments (a solo, keys only) also start at the next phrase and go back to
 * normal on their own; the song doesn't end in the middle of one. Pure: the
 * engine asks for each bar's plan as the bar comes up.
 */

/** One-off band moments: a solo, the others resting, or ending the song now. */
export type MomentKind = "solo" | "keys-only" | "end";

/** How long the others rest for "keys only". */
const KEYS_ONLY_BARS = 8;

/** Bars of the ending: the tonic chord struck softly, then left to ring. */
export const ENDING_BARS = 2;
/** Bars of a Segue: the bridge into the next Song. */
export const SEGUE_BARS = 1;
/** Phrases are four bars; endings and moments wait for the next one. */
const PHRASE = 4;

export type BarPlan =
  | {
      kind: "tune";
      /** 0-based Chorus and bar within it. */
      chorus: number;
      bar: number;
      /** 0–1 through the planned song (it wraps when the song stays on). */
      progress: number;
      /** The lead (or the keys) stretches out; `soloStarts` on its first bar. */
      solo: boolean;
      soloStarts: boolean;
      /** Everyone but the keys rests. */
      keysOnly: boolean;
    }
  | { kind: "ending"; step: number }
  | { kind: "segue" }
  /** `segue`: the band carries straight on into the next Song. */
  | { kind: "done"; segue: boolean };

export interface Song {
  /** The plan for the bar about to play, and move on one bar. */
  step(stay: boolean): BarPlan;
  /** End at the next phrase. */
  wrapUp(): void;
  /** Take back a wrap-up that hasn't reached its ending yet. */
  unwrap(): void;
  /** Start a moment at the next phrase ("end" wraps up). */
  moment(kind: MomentKind): void;
  readonly ending: boolean;
}

export function createSong(bars: number, choruses: number): Song {
  let chorus = 0;
  let bar = 0;
  let ending: number | null = null;
  let segue: number | null = null;
  let wrap = false;
  let pending: Exclude<MomentKind, "end"> | null = null;
  let solo = 0;
  let keysOnly = 0;
  const length = Math.max(1, bars * choruses);

  return {
    step(stay) {
      const atPhrase = bar % PHRASE === 0;
      if (ending === null && segue === null) {
        const inMoment = solo > 0 || keysOnly > 0 || pending !== null;
        // Asked to end: the full ending. Run its course: a Segue.
        if (wrap && atPhrase) ending = 0;
        else if (!stay && atPhrase && chorus >= choruses && !inMoment) segue = 0;
      }
      if (segue !== null) {
        if (segue >= SEGUE_BARS) return { kind: "done", segue: true };
        segue++;
        return { kind: "segue" };
      }
      if (ending !== null) {
        if (ending >= ENDING_BARS) return { kind: "done", segue: false };
        return { kind: "ending", step: ending++ };
      }
      let soloStarts = false;
      if (pending && atPhrase) {
        // A new moment takes over from the one playing.
        if (pending === "solo") {
          solo = bars;
          soloStarts = true;
          keysOnly = 0;
        } else {
          keysOnly = KEYS_ONLY_BARS;
          solo = 0;
        }
        pending = null;
      }
      const plan: BarPlan = {
        kind: "tune",
        chorus,
        bar,
        progress: ((chorus * bars + bar) % length) / length,
        solo: solo > 0,
        soloStarts,
        keysOnly: keysOnly > 0,
      };
      if (solo > 0) solo--;
      if (keysOnly > 0) keysOnly--;
      bar++;
      if (bar >= bars) {
        bar = 0;
        chorus++;
      }
      return plan;
    },
    wrapUp() {
      wrap = true;
    },
    unwrap() {
      wrap = false;
    },
    moment(kind) {
      if (kind === "end") wrap = true;
      else pending = kind;
    },
    get ending() {
      return ending !== null || segue !== null || wrap;
    },
  };
}
