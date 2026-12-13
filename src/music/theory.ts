/**
 * Per-bar playing for the rhythm section: keys voicings and comping, bass
 * lines, drums, and swing timing. Pure and seeded — no Tone.js here.
 *
 * Pitches are MIDI numbers; `key` is the tonic pitch class being played in.
 */

import { INTERVALS, chordRootPc, mod12, type Bar, type Chord } from "./chords";
import type { Feel } from "./standards";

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
const HUSHED = 0.3;
export const COOKING = 0.65;

/** A velocity multiplier for an intensity: exactly 1 at the middle (0.5). */
const lift = (energy: number, amount: number) => 1 + (energy - 0.5) * amount;

/** Hushed keys play shells: just the 3rd and 7th of the voicing. */
function shell(voicing: number[], chord: Chord, key: number): number[] {
  const guide = voicingPitchClasses(chord, key).slice(0, 2);
  const s = voicing.filter((n) => guide.includes(n % 12));
  return s.length ? s : voicing.slice(0, 2);
}

/** Cooking keys fill out: the root underneath, the bottom note doubled an octave up. */
function fuller(voicing: number[], chord: Chord, key: number): number[] {
  if (voicing.length === 0) return voicing;
  const root = chordRootPc(chord, key);
  let low = voicing[0]! - 1;
  while (low % 12 !== root) low--;
  const double = voicing[0]! + 12;
  const notes = voicing.includes(double) ? voicing : [...voicing, double].sort((a, b) => a - b);
  return [low, ...notes];
}

/**
 * Keys comping. When the Lead is playing (`leadBusy`), the keys stay out of
 * its way: one soft hit per chord. When the Lead lays out, the keys get
 * chattier: re-stabs and a small top-voice fill. `energy` (the intensity,
 * 0.5 = middle) thins them to shells when hushed and fills them out when
 * cooking. `fillScale` (from Focus) thins out the top-voice fills.
 */
export function keysEvents(
  bar: Bar,
  key: number,
  previousVoicing: number[] | null,
  density: number,
  leadBusy: boolean,
  feel: Feel,
  rng: () => number,
  energy = 0.5,
  fillScale = 1,
): { events: NoteEvent[]; lastVoicing: number[] | null } {
  const events: NoteEvent[] = [];
  let prev = previousVoicing;
  const soft = (leadBusy ? 0.8 : 1) * lift(energy, 0.5);
  const hushed = energy < HUSHED;
  const cooking = energy > COOKING;
  for (const seg of barSegments(bar)) {
    const voiced = voiceChord(seg.chord, key, prev);
    prev = voiced;
    const voicing = hushed ? shell(voiced, seg.chord, key) : cooking ? fuller(voiced, seg.chord, key) : voiced;
    // Bossa comps on the "and"s; everything else hits the change.
    const start = feel === "bossa" && rng() < 0.5 ? seg.slot + 1 : seg.slot;
    events.push({
      slot: start,
      notes: voicing,
      length: seg.length - (start - seg.slot) - 0.3,
      velocity: (0.55 + rng() * 0.15) * soft,
      strumMs: 8 + rng() * 28,
    });
    if (!hushed && !leadBusy && seg.length === 8 && rng() < 0.2 + density * 0.45 + (cooking ? 0.3 : 0)) {
      events.push({ slot: 3, notes: voicing.slice(1), length: 4, velocity: (0.32 + rng() * 0.1) * lift(energy, 0.5), strumMs: 6 + rng() * 10 });
    }
  }
  // Top-voice fill when the Lead rests: neighbour tones around the top note.
  if (!hushed && !leadBusy && prev && prev.length > 0 && rng() < (0.25 + density * 0.4) * fillScale) {
    const top = prev[prev.length - 1]! + 12;
    const shape = rng() < 0.5 ? [2, 0, -1, 0] : [0, 2, 4, 2];
    const slots = [5, 6, 7];
    slots.forEach((s, i) =>
      events.push({ slot: s, notes: [top + shape[i]!], length: 0.9, velocity: 0.3 + rng() * 0.1 }),
    );
  }
  return { events, lastVoicing: prev };
}

/** Put a pitch class into the upright's sweet spot (A1–A♭2). */
function bassPitch(pc: number): number {
  return 33 + mod12(pc - 33);
}

function fifthAbove(chord: Chord): number {
  return INTERVALS[chord.quality].includes(6) ? 6 : 7;
}

/**
 * Bass: a relaxed two-feel by default, walking quarters now and then, and a
 * root–fifth pattern for bossa. A chromatic approach often leads into the
 * next bar's root.
 */
export function bassEvents(
  bar: Bar,
  nextBar: Bar,
  key: number,
  density: number,
  feel: Feel,
  rng: () => number,
  energy = 0.5,
): NoteEvent[] {
  const vel = lift(energy, 0.3);
  return bassLine(bar, nextBar, key, density, feel, rng, energy).map((e) => (vel === 1 ? e : { ...e, velocity: Math.min(1, e.velocity * vel) }));
}

/** How likely the bass walks a bar: more with density, much more when cooking. Ballads only walk when cooking hard. */
function walkChance(density: number, feel: Feel, energy: number): number {
  if (feel === "ballad") return energy > 0.8 ? 0.5 : 0;
  return 0.15 + density * 0.5 + Math.max(0, energy - 0.5) * 2;
}

function bassLine(bar: Bar, nextBar: Bar, key: number, density: number, feel: Feel, rng: () => number, energy: number): NoteEvent[] {
  const events: NoteEvent[] = [];
  const segs = barSegments(bar);
  const nextRoot = bassPitch(chordRootPc(nextBar[0]!, key));

  // Hushed: one long note per chord.
  if (energy < HUSHED) {
    return segs.map((seg) => ({ slot: seg.slot, notes: [bassPitch(chordRootPc(seg.chord, key))], length: seg.length - 0.4, velocity: 0.8 }));
  }

  if (feel === "bossa") {
    for (const seg of segs) {
      const root = bassPitch(chordRootPc(seg.chord, key));
      const fifth = root + fifthAbove(seg.chord) - (root + 7 > 45 ? 12 : 0);
      events.push({ slot: seg.slot, notes: [root], length: 2.6, velocity: 0.85 });
      events.push({ slot: seg.slot + 3, notes: [fifth], length: 1, velocity: 0.65 });
      if (seg.length === 8) {
        events.push({ slot: 4, notes: [fifth], length: 2.6, velocity: 0.8 });
        events.push({ slot: 7, notes: [root], length: 1, velocity: 0.6 });
      }
    }
    return events;
  }

  const chance = walkChance(density, feel, energy);
  const walk = chance > 0 && rng() < chance;
  if (walk) {
    // Four quarters: chord tones, then a chromatic approach to the next root.
    segs.forEach((seg, si) => {
      const root = bassPitch(chordRootPc(seg.chord, key));
      const tones = INTERVALS[seg.chord.quality].filter((i) => i < 12).map((i) => root + i);
      const beats = seg.length / 2;
      for (let b = 0; b < beats; b++) {
        const lastBeat = si === segs.length - 1 && b === beats - 1;
        let n: number;
        if (b === 0) n = root;
        else if (lastBeat) n = rng() < 0.5 ? nextRoot - 1 : nextRoot + 1;
        else n = tones[1 + Math.floor(rng() * (tones.length - 1))]!;
        if (n > 46) n -= 12;
        events.push({ slot: seg.slot + b * 2, notes: [n], length: 1.8, velocity: b === 0 ? 0.85 : 0.68 + rng() * 0.08 });
      }
    });
    return events;
  }

  segs.forEach((seg, si) => {
    const root = bassPitch(chordRootPc(seg.chord, key));
    const halfway = seg.slot + seg.length / 2;
    events.push({ slot: seg.slot, notes: [root], length: seg.length / 2 - 0.2, velocity: 0.85 + rng() * 0.1 });
    const fifth = root + fifthAbove(seg.chord);
    events.push({
      slot: halfway,
      notes: [rng() < 0.6 ? (fifth > 45 ? fifth - 12 : fifth) : root],
      length: seg.length / 2 - (si === segs.length - 1 ? 1.2 : 0.2),
      velocity: 0.7 + rng() * 0.1,
    });
  });
  if (rng() < 0.25 + density * 0.4) {
    events.push({ slot: 7, notes: [rng() < 0.5 ? nextRoot - 1 : nextRoot + 1], length: 0.8, velocity: 0.58 });
  }
  return events;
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
