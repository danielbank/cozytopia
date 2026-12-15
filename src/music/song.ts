/**
 * One Song on the radio, bar by bar: its Sections in order, then done (the
 * engine moves to the next Song).
 *
 * When the Song runs its course, the Outro's last bar becomes the Segue's
 * bridge bar and the next Song follows with the band still playing. "Next
 * song" (a skip, or a new Song asked for) lands on the tonic at the very
 * next bar and the next Song follows a bar later; "end" plays the full
 * two-bar ending from the next bar. "Stay on this song" goes round again from the first A instead of
 * playing the Outro.
 *
 * Moments start on the next bar. A solo takes the rest of the B it's asked
 * in, or the remaining answer bars of an A or A′ (the Hook still plays on
 * time); asked in the Intro or Outro, it waits for the next such Section.
 * Keys only goes back to normal on its own. Pure: the engine asks for each bar's
 * plan as the bar comes up.
 */

import type { Section, SectionName } from "./arrangement";

/** One-off band moments: a solo, the others resting, or ending the song now. */
export type MomentKind = "solo" | "keys-only" | "end";

/** How long the others rest for "keys only". */
const KEYS_ONLY_BARS = 8;

/** Bars of the ending: the tonic chord struck softly, then left to ring. */
export const ENDING_BARS = 2;
/** A skip's ending: the tonic struck, and the next Song in a bar later. */
export const SKIP_ENDING_BARS = 1;
/** Bars of a Segue: the Outro's last bar, the bridge into the next Song. */
export const SEGUE_BARS = 1;
/** Where a solo plays in a Section: all of a B, or an A′'s answer bars. */
export type SoloSpan = "section" | "answers" | null;

export type BarPlan =
  | {
      kind: "tune";
      /** Index of the Section in the plan, its name, and the bar within it (0-based). */
      section: number;
      name: SectionName;
      bar: number;
      /** The Section's length in bars. */
      bars: number;
      /** Where this bar sits in the Song's plan (0-based), and bars played since the Song began. */
      songBar: number;
      count: number;
      /** Where the solo plays in this Section, decided as it starts. */
      soloSpan: SoloSpan;
      /** The lead (or the keys) stretches out this bar. */
      solo: boolean;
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
  /** End from the next bar; `quick` (a skip) plays the one-bar ending. */
  wrapUp(quick?: boolean): void;
  /** Take back a wrap-up that hasn't reached its ending yet. */
  unwrap(): void;
  /** Start a moment from the next bar ("end" wraps up with the full ending). */
  moment(kind: MomentKind): void;
  /** Whether a solo asked for now would still find a B or A′ in this Song. */
  soloSlot(stay: boolean): boolean;
  readonly ending: boolean;
  readonly sections: readonly Section[];
}

/** Whether the Lead solos in a Section's bar, given the Section's solo span. */
export const soloesAt = (span: SoloSpan, bar: number) => span === "section" || (span === "answers" && bar % 4 >= 2);

export function createSong(sections: readonly Section[]): Song {
  let index = 0;
  let bar = 0;
  let count = 0;
  let ending: number | null = null;
  let segue: number | null = null;
  let wrap = false;
  let endingBars = ENDING_BARS;
  let pendingSolo = false;
  let pendingKeys = false;
  let soloSpan: SoloSpan = null;
  let keysOnly = 0;
  const firstA = Math.max(0, sections.findIndex((s) => s.name === "A"));
  const outro = sections.findIndex((s) => s.name === "outro");

  /** Sections still to come after `i`, in the order they'll play (round again when staying). */
  const ahead = (i: number, stay: boolean): Section[] => {
    const rest = sections.slice(i + 1).filter((s) => s.name !== "outro");
    return stay ? [...rest, ...sections.slice(firstA).filter((s) => s.name !== "outro")] : rest;
  };
  /** The solo's span in Section `i`, if a pending solo lands there: all of a B, or an A's answer bars. */
  const soloSpanFor = (i: number): SoloSpan => {
    const name = sections[i]!.name;
    if (name === "B") return "section";
    if (name === "A" || name === "A2") return "answers";
    return null;
  };

  return {
    sections,
    step(stay) {
      const s = sections[index]!;
      if (ending === null && segue === null) {
        if (wrap) ending = 0;
        // The Outro's last bar is the bridge bar.
        else if (!stay && index === outro && bar === s.bars - 1) segue = 0;
      }
      if (segue !== null) {
        if (segue >= SEGUE_BARS) return { kind: "done", segue: true };
        segue++;
        return { kind: "segue" };
      }
      if (ending !== null) {
        if (ending >= endingBars) return { kind: "done", segue: false };
        return { kind: "ending", step: ending++ };
      }
      if (bar === 0) soloSpan = null;
      if (pendingSolo) {
        soloSpan = soloSpanFor(index);
        if (soloSpan) pendingSolo = false;
      }
      if (pendingKeys) {
        keysOnly = KEYS_ONLY_BARS;
        pendingKeys = false;
        soloSpan = null;
      }
      const solo = soloesAt(soloSpan, bar);
      const plan: BarPlan = {
        kind: "tune",
        section: index,
        name: s.name,
        bar,
        bars: s.bars,
        songBar: s.start + bar,
        count,
        soloSpan,
        solo: solo && keysOnly === 0,
        keysOnly: keysOnly > 0,
      };
      if (keysOnly > 0) keysOnly--;
      count++;
      bar++;
      if (bar >= s.bars) {
        bar = 0;
        index++;
        // Staying: round again from the first A instead of the Outro.
        if (index >= sections.length || (stay && index === outro)) index = firstA;
      }
      return plan;
    },
    wrapUp(quick = false) {
      wrap = true;
      endingBars = quick ? SKIP_ENDING_BARS : ENDING_BARS;
    },
    unwrap() {
      wrap = false;
    },
    moment(kind) {
      if (kind === "end") {
        wrap = true;
        endingBars = ENDING_BARS;
      }
      else if (kind === "solo") {
        pendingSolo = true;
        pendingKeys = false;
      } else {
        pendingKeys = true;
        pendingSolo = false;
      }
    },
    soloSlot(stay) {
      if (wrap || ending !== null || segue !== null) return false;
      const here = sections[index]!;
      const answersLeft = (here.name === "A" || here.name === "A2") && bar < here.bars - 1;
      return here.name === "B" || answersLeft || ahead(index, stay).some((s) => s.name === "B" || s.name === "A" || s.name === "A2");
    },
    get ending() {
      return ending !== null || segue !== null || wrap;
    },
  };
}
