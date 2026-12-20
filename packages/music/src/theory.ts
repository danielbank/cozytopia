/**
 * The rhythm section's harmony: keys voicings, where the bass sits, the
 * ending and the Segue, and swung-eighth timing. Where the notes fall in the
 * bar comes from the Groove (see groove.ts). Pure — no Tone.js here.
 *
 * Pitches are MIDI numbers; `key` is the tonic pitch class being played in.
 */

import { INTERVALS, chordRootPc, mod12, type Bar, type Chord } from "./chords";

// ---------------------------------------------------------------------------
// Keys voicings
// ---------------------------------------------------------------------------

/** Keys voicings live in this range (E3–D5): warm, out of the bass's way. */
export const VOICING_LOW = 52;
export const VOICING_HIGH = 74;

/**
 * Rootless voicing: drop the root (the bass has it) and keep up to four
 * colour tones, preferring 3rd, 7th, 9th, then 6th/13th, then 5th/11th.
 */
export function voicingPitchClasses(chord: Chord, key: number): number[] {
  const root = chordRootPc(chord, key);
  const ivs = INTERVALS[chord.quality].filter((i) => i % 12 !== 0);
  const rank = (i: number) => {
    const m = i % 12;
    if (m === 3 || m === 4) return 0;
    if (m === 10 || m === 11) return 1;
    if (m === 1 || m === 2) return 2;
    if (m === 9) return 3;
    return 4;
  };
  return [...ivs]
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, 4)
    .map((i) => (root + i) % 12);
}

function candidateVoicings(pcs: number[]): number[][] {
  const out: number[][] = [];
  for (let rot = 0; rot < pcs.length; rot++) {
    const order = [...pcs.slice(rot), ...pcs.slice(0, rot)];
    for (let base = VOICING_LOW; base < VOICING_LOW + 12; base++) {
      if (base % 12 !== order[0]) continue;
      const notes = [base];
      for (const pc of order.slice(1)) {
        let n = notes[notes.length - 1]! + 1;
        while (n % 12 !== pc) n++;
        notes.push(n);
      }
      if (notes[notes.length - 1]! <= VOICING_HIGH) out.push(notes);
    }
  }
  return out;
}

/** Pick the voicing that moves least from `previous` (smooth voice leading). */
export function voiceChord(chord: Chord, key: number, previous: number[] | null): number[] {
  const pcs = voicingPitchClasses(chord, key);
  // Wide four-note shapes may not fit the range; fall back to three voices.
  let candidates = candidateVoicings(pcs);
  if (candidates.length === 0) candidates = candidateVoicings(pcs.slice(0, 3));
  if (candidates.length === 0) return [];
  if (!previous || previous.length === 0) return minBy(candidates, (v) => Math.abs(avg(v) - 62));
  const prevAvg = avg(previous);
  return minBy(candidates, (v) => {
    const movement = v.reduce((sum, n) => sum + Math.min(...previous.map((p) => Math.abs(p - n))), 0);
    return movement + Math.abs(avg(v) - prevAvg) * 0.5 + Math.abs(avg(v) - 62) * 0.3;
  });
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

/** A note relative to the bar start; `slot` is a swung-eighth position 0–7. */
export interface NoteEvent {
  slot: number;
  notes: number[];
  /** Length in eighth-note slots. */
  length: number;
  velocity: number;
  /** For chords: spread notes over this many ms, low to high. */
  strumMs?: number;
}

interface DrumEvent {
  slot: number;
  voice: "kick" | "brush" | "swish" | "ride" | "rim";
  velocity: number;
}

export function barSegments(bar: Bar): { chord: Chord; slot: number; length: number }[] {
  const len = 8 / bar.length;
  return bar.map((chord, i) => ({ chord, slot: i * len, length: len }));
}

/** Below this intensity the band is hushed; above `COOKING` it's cooking. */
export const HUSHED = 0.3;
export const COOKING = 0.65;

/** A velocity multiplier for an intensity: exactly 1 at the middle (0.5). */
export const lift = (energy: number, amount: number) => 1 + (energy - 0.5) * amount;

/** Hushed keys play shells: just the 3rd and 7th of the voicing. */
export function shell(voicing: number[], chord: Chord, key: number): number[] {
  const guide = voicingPitchClasses(chord, key).slice(0, 2);
  const s = voicing.filter((n) => guide.includes(n % 12));
  return s.length ? s : voicing.slice(0, 2);
}

/** Cooking keys fill out: the root underneath, the bottom note doubled an octave up. */
export function fuller(voicing: number[], chord: Chord, key: number): number[] {
  if (voicing.length === 0) return voicing;
  const root = chordRootPc(chord, key);
  let low = voicing[0]! - 1;
  while (low % 12 !== root) low--;
  const double = voicing[0]! + 12;
  const notes = voicing.includes(double) ? voicing : [...voicing, double].sort((a, b) => a - b);
  return [low, ...notes];
}

/** Put a pitch class into the bass's sweet spot (A1–A♭2). */
export function bassPitch(pc: number): number {
  return 33 + mod12(pc - 33);
}

export function fifthAbove(chord: Chord): number {
  return INTERVALS[chord.quality].includes(6) ? 6 : 7;
}

// ---------------------------------------------------------------------------
// The ending
// ---------------------------------------------------------------------------

export interface EndingEvents {
  keys: NoteEvent[];
  bass: NoteEvent[];
  lead: NoteEvent[];
  drums: DrumEvent[];
}

/**
 * A song's gentle ending: everyone lands softly together on the tonic chord
 * (a slow roll on the keys, a long low root, one soft cymbal touch, the lead
 * on a chord tone up top) and lets it ring through the next bar.
 */
export function endingEvents(minor: boolean, key: number, previousVoicing: number[] | null): EndingEvents {
  const tonic: Chord = { degree: 0, quality: minor ? "m9" : "69" };
  const voicing = voiceChord(tonic, key, previousVoicing);
  let top = (voicing[voicing.length - 1] ?? 64) + 12;
  while (top > 84) top -= 12;
  const ring = 15;
  return {
    keys: [{ slot: 0, notes: voicing, length: ring, velocity: 0.5, strumMs: 90 }],
    bass: [{ slot: 0, notes: [bassPitch(key)], length: ring, velocity: 0.7 }],
    lead: [{ slot: 0.5, notes: [top], length: ring - 1, velocity: 0.42 }],
    drums: [
      { slot: 0, voice: "kick", velocity: 0.5 },
      { slot: 0, voice: "swish", velocity: 0.35 },
      { slot: 0, voice: "ride", velocity: 0.3 },
    ],
  };
}

/** The Segue's bridge chord, in the next Song's key: its dominant, suspended. */
export const SEGUE_CHORD: Chord = { degree: 7, quality: "7sus" };

export interface SegueEvents {
  keys: NoteEvent[];
  bass: NoteEvent[];
  drums: DrumEvent[];
  /** The bridge's keys voicing, for the next Song to lead on from. */
  voicing: number[];
}

/**
 * The Segue's bridge bar: a soft V7sus of the next Song's key on the keys
 * and bass, with a light ride on each beat, leading into its first bar.
 */
export function segueEvents(nextKey: number, previousVoicing: number[] | null): SegueEvents {
  const voicing = voiceChord(SEGUE_CHORD, nextKey, previousVoicing);
  return {
    keys: [{ slot: 0, notes: voicing, length: 7.5, velocity: 0.42, strumMs: 40 }],
    bass: [{ slot: 0, notes: [bassPitch(mod12(nextKey + 7))], length: 7.5, velocity: 0.6 }],
    drums: [
      { slot: 0, voice: "swish", velocity: 0.22 },
      ...[0, 2, 4, 6].map((slot, i) => ({ slot, voice: "ride" as const, velocity: 0.24 + (i % 2) * 0.04 })),
    ],
    voicing,
  };
}

// ---------------------------------------------------------------------------
// Timing
// ---------------------------------------------------------------------------

/**
 * Seconds from bar start to a swung-eighth slot. `swing` is where the offbeat
 * lands within the beat: 0.5 = straight, 0.67 = triplet feel. Fractional
 * slots interpolate.
 */
export function slotToSeconds(slot: number, bpm: number, swing: number): number {
  const beat = 60 / bpm;
  const whole = Math.floor(slot);
  const frac = slot - whole;
  const at = (s: number) => Math.floor(s / 2) * beat + (s % 2 === 1 ? swing * beat : 0);
  if (frac === 0) return at(whole);
  return at(whole) + (at(whole + 1) - at(whole)) * frac;
}

export function slotsToSeconds(length: number, bpm: number): number {
  return (length * 60) / bpm / 2;
}

function avg(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function minBy<T>(xs: T[], f: (x: T) => number): T {
  let best: T = xs[0] as T;
  let bestScore = f(best);
  for (const x of xs.slice(1)) {
    const s = f(x);
    if (s < bestScore) {
      best = x;
      bestScore = s;
    }
  }
  return best;
}
