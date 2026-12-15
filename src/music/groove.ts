/**
 * Grooves: a hand-written library of one- and two-bar rhythms that the
 * drums, the keys and the bass all read, so they hit together. Bounce (0–5)
 * picks one, from straight-ahead (G0) to the bounciest (G5).
 *
 * Each Groove bar is a 16-step row per part: kick, snare and hats for the
 * drums, keys stabs and pushes, and (optionally) where the bass lands; the
 * bass copies the kick otherwise. Each Groove also carries its own swing and
 * how late its snare sits.
 *
 * Two swing styles: "16th" (MPC swing, only the e and a of each beat move)
 * and "8th" (the & moves, the sixteenths in between follow).
 *
 * Pure and seeded: the engine asks for each bar's hits and notes.
 */

import { chordRootPc, type Bar, type Chord } from "./chords";
import { fillTail, stepToSeconds, type BeatHit, type BeatVoice } from "./beat";
import { swingRatio, EXPRESSION_DEFAULTS } from "./expression";
import { COOKING, HUSHED, bassPitch, fifthAbove, fuller, lift, shell, voiceChord } from "./theory";

/**
 * One bar: 16 characters per row, one per sixteenth. `X` accent, `x` normal,
 * `o` soft, `g` ghost, `O` open hat, `.` rest. A bar without a keys row
 * repeats the keys of the bar before; without a bass row the bass copies the kick.
 */
export interface GrooveBar {
  kick: string;
  snare: string;
  hat: string;
  keys?: string;
  bass?: string;
}

export interface Groove {
  id: string;
  /** Its Bounce, 0 straight … 5 bounciest. */
  bounce: number;
  label: string;
  /** Where its offbeats land, 0.5 straight … 0.67 triplet. */
  swing: number;
  /** How far behind the beat its backbeat snare sits. */
  snareLateMs: number;
  bars: GrooveBar[];
}

const HAT = "x.o.x.o.x.o.x.o.";
const HAT_OPEN_END = "x.o.x.o.x.o.x.O.";

export const GROOVES: readonly Groove[] = [
  { id: "G0", bounce: 0, label: "straight", swing: 0.54, snareLateMs: 0, bars: [{ kick: "X.......X.......", snare: "....X.......X...", hat: HAT, keys: "X.......x......." }] },
  {
    id: "G1",
    bounce: 1,
    label: "boom bap",
    swing: 0.58,
    snareLateMs: 15,
    bars: [
      { kick: "X.........x.....", snare: "....X.......X..g", hat: HAT, keys: "X.........x....." },
      { kick: "X......x..x.....", snare: "....X.......X..g", hat: HAT, keys: "X.........x....." },
    ],
  },
  {
    id: "G2",
    bounce: 2,
    label: "ghost snares",
    swing: 0.6,
    snareLateMs: 15,
    bars: [
      { kick: "X.........x.....", snare: "....X..g....X...", hat: HAT, keys: "X.....x........." },
      { kick: "X.........x..x..", snare: "....X..g....X..g", hat: HAT_OPEN_END, keys: "..............x." },
    ],
  },
  {
    id: "G3",
    bounce: 3,
    label: "wandering kick",
    swing: 0.62,
    snareLateMs: 20,
    bars: [{ kick: "X.....x..x......", snare: "....X.......X..g", hat: HAT, keys: "X.....x.......x.", bass: "X.....x..x......" }],
  },
  {
    id: "G4",
    bounce: 4,
    label: "lazy snare",
    swing: 0.64,
    snareLateMs: 65,
    bars: [
      { kick: "X........x......", snare: "....X.......X...", hat: HAT, keys: "..x.....X......." },
      { kick: "X......x.x......", snare: "....X.......X..g", hat: HAT_OPEN_END, keys: "..x.....X......." },
    ],
  },
  {
    id: "G5",
    bounce: 5,
    label: "half-time",
    swing: 0.62,
    snareLateMs: 20,
    bars: [
      { kick: "X.....x....x....", snare: "........X.......", hat: HAT, keys: "X..........x...." },
      { kick: "X..x.......x....", snare: "........X.......", hat: HAT_OPEN_END, keys: "X..........x...." },
    ],
  },
];

export const MAX_BOUNCE = GROOVES.length - 1;
export const DEFAULT_BOUNCE = 2;

/** The Groove a Bounce picks (rounded and clamped to 0–5). */
export function grooveFor(bounce: number): Groove {
  const b = Number.isFinite(bounce) ? Math.round(bounce) : DEFAULT_BOUNCE;
  return GROOVES[Math.min(MAX_BOUNCE, Math.max(0, b))]!;
}

// --- Timing -------------------------------------------------------------------

export type SwingStyle = "16th" | "8th";
export const SWING_STYLES: readonly SwingStyle[] = ["16th", "8th"];
export const DEFAULT_SWING_STYLE: SwingStyle = "16th";
export const isSwingStyle = (v: unknown): v is SwingStyle => (SWING_STYLES as readonly unknown[]).includes(v);

/**
 * Seconds from the bar's start to a sixteenth step. 16th (MPC) swing moves
 * only the e and a of each beat, later by a beat × (swing − 0.5) × 0.5; the
 * & stays on the grid. 8th swing moves the & to `swing` of the beat and the
 * sixteenths in between with it.
 */
export function stepSeconds(step: number, bpm: number, swing: number, style: SwingStyle): number {
  if (style === "8th") return stepToSeconds(step, bpm, swing);
  const beat = 60 / bpm;
  const base = (step * beat) / 4;
  return step % 2 === 1 ? base + beat * (swing - 0.5) * 0.5 : base;
}

/** The swing for the eighth-note parts (the Lead, the ending): straight under 16th swing, so its & stays on the grid. */
export const eighthSwing = (swing: number, style: SwingStyle) => (style === "16th" ? 0.5 : swing);

/** Where the room's swing setting sits when the Groove plays its own swing. */
const SWING_CENTRE = swingRatio(EXPRESSION_DEFAULTS.swing);

/** The swing a Groove plays at: its own, moved as far as the room's setting is from the default. */
export function grooveSwing(groove: Groove, roomSwing: number): number {
  const s = groove.swing + (Number.isFinite(roomSwing) ? roomSwing - SWING_CENTRE : 0);
  return Math.min(0.7, Math.max(0.5, s));
}

// --- Reading a Groove ---------------------------------------------------------------

export const VEL: Readonly<Record<string, number>> = { X: 0.9, x: 0.6, o: 0.4, g: 0.28, O: 0.6 };

interface RowHit {
  step: number;
  mark: string;
}
const hitsOf = (row: string): RowHit[] => [...row].flatMap((mark, step) => (mark === "." || step > 15 ? [] : [{ step, mark }]));

/** The Groove's bar for the Song's bar `songBar` (0 = its first). */
export const grooveBar = (g: Groove, songBar: number): GrooveBar => g.bars[mod(songBar, g.bars.length)]!;

/** The keys row for a bar: its own, else the last bar before it that has one. */
export function keysRow(g: Groove, songBar: number): string {
  const i = mod(songBar, g.bars.length);
  for (let k = i; k >= 0; k--) if (g.bars[k]!.keys) return g.bars[k]!.keys!;
  return g.bars.find((b) => b.keys)?.keys ?? "X...............";
}

/** Where the bass lands in a bar: its own row, else the kick's. */
export const bassRow = (g: Groove, songBar: number): string => {
  const b = grooveBar(g, songBar);
  return b.bass ?? b.kick;
};

/** The step a keys hit pushes from: on or after the & of 4 it plays the next bar's chord early. */
export const PUSH_STEP = 14;
/** The step from which the bass lands on the next bar's root. */
export const BASS_LEAD_IN_STEP = 13;

/** The chord sounding at a step: the bar's chords share it evenly. */
export function chordAt(bar: Bar, step: number): Chord {
  const n = Math.max(1, bar.length);
  return bar[Math.min(n - 1, Math.floor((step * n) / 16))]!;
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}
/** Small random velocity spread, ± this much. */
const HUMAN_VEL = 0.06;
const human = (rng: () => number) => (rng() * 2 - 1) * HUMAN_VEL;

/** A note in sixteenths from the bar's start. */
export interface StepEvent {
  step: number;
  notes: number[];
  /** Length in sixteenths. */
  steps: number;
  velocity: number;
  /** For chords: spread notes over this many ms, low to high. */
  strumMs?: number;
}

// --- Drums ----------------------------------------------------------------------

/** The bar the snare joins at when the drums come in from nothing. */
export const SNARE_ENTRY_BAR = 4;

export interface DrumOptions {
  /** The intensity this bar (0.5 = middle). */
  energy: number;
  /** Busy-ness, 0–1: thins the hats and ghosts, or adds soft sixteenths. */
  density: number;
  /** A phrase's last bar: the end becomes a fill. */
  fill: boolean;
  /** The stretch before the Song ends: no open hats or ghosts. */
  settle: boolean;
  /** The drums carried on from the last Song: everything plays from the top. */
  built?: boolean;
  /** 0–1, from Focus: softer fills. */
  calm?: number;
  rng: () => number;
}

/**
 * The drums' hits for one bar. Kick and hats from the top; the snare joins
 * on bar 4 (unless the drums carried on). The backbeat snare sits the
 * Groove's lazy offset late; ghosts don't.
 */
export function grooveDrums(g: Groove, songBar: number, o: DrumOptions): BeatHit[] {
  const { rng } = o;
  const bar = grooveBar(g, songBar);
  const up = lift(o.energy, 0.5);
  const hits: BeatHit[] = [];
  const add = (step: number, voice: BeatVoice, v: number, lateMs = 0) => hits.push({ step, voice, velocity: clamp01((v + human(rng)) * up), ...(lateMs ? { lateMs } : {}) });

  for (const { step, mark } of hitsOf(bar.kick)) add(step, "kick", VEL[mark] ?? 0.6);
  for (const { step, mark } of hitsOf(bar.hat)) {
    if (mark === "O") {
      if (!o.settle) add(step, "openhat", VEL.O!);
      continue;
    }
    // Sparse players keep only the hats on the beat.
    if (o.density < 0.25 && step % 4 !== 0) continue;
    add(step, "hat", (VEL[mark] ?? 0.4) * 0.8);
  }
  // Busy players add soft sixteenths on the a of a beat now and then.
  if (o.density > 0.7) {
    for (const step of [3, 7, 11, 15]) if (rng() < (o.density - 0.7) * 2) add(step, "hat", 0.22);
  }
  if (o.built || songBar >= SNARE_ENTRY_BAR) {
    for (const { step, mark } of hitsOf(bar.snare)) {
      if (mark === "g" && (o.settle || o.density < 0.15)) continue;
      add(step, "snare", VEL[mark] ?? 0.6, mark === "g" ? 0 : g.snareLateMs);
    }
  }
  if (!o.fill) return hits;
  const voices = new Set(hits.map((h) => h.voice));
  voices.add("snare");
  return fillTail(hits, voices, rng, o.calm ?? 0).map((h) => ({ ...h, velocity: clamp01(h.velocity) }));
}

// --- Keys -----------------------------------------------------------------------

export interface KeysOptions {
  /** The keys pushed this bar's chord at the end of the last bar: skip the downbeat. */
  pushedIn: boolean;
  density: number;
  /** The Lead is playing this bar: the keys play softer and leave the top free. */
  leadBusy: boolean;
  energy: number;
  /** Scales the top-voice fill when the Lead rests (from Focus). */
  fillScale?: number;
  rng: () => number;
}

/**
 * The keys for one bar: voiced chords on the Groove's keys hits. A hit on
 * the & of 4 (or later) is a push: it plays the next bar's chord early, and
 * the next bar skips its downbeat hit. A chord change inside the bar that no
 * hit lands on gets a soft stab of its own. Hushed keys play shells and hold
 * longer; cooking keys fill out.
 */
export function grooveKeys(
  bar: Bar,
  nextBar: Bar,
  key: number,
  previousVoicing: number[] | null,
  g: Groove,
  songBar: number,
  o: KeysOptions,
): { events: StepEvent[]; lastVoicing: number[] | null; pushes: boolean } {
  const { rng } = o;
  const hushed = o.energy < HUSHED;
  const cooking = o.energy > COOKING;
  const sparse = o.density < 0.25;
  const long = hushed || sparse;
  const soft = (o.leadBusy ? 0.8 : 1) * lift(o.energy, 0.5);

  let hits = hitsOf(keysRow(g, songBar));
  if (sparse) hits = hits.filter((h, i) => i === 0 || h.step >= PUSH_STEP);
  if (o.pushedIn) hits = hits.filter((h) => h.step !== 0);
  // A chord change mid-bar always sounds.
  const n = Math.max(1, bar.length);
  for (let c = 1; c < n; c++) {
    const from = (16 * c) / n;
    const to = (16 * (c + 1)) / n;
    if (!hits.some((h) => h.step >= from && h.step < Math.min(to, PUSH_STEP))) hits.push({ step: from, mark: "o" });
  }
  // A busy band adds a soft re-stab on a free &.
  if (!hushed && !o.leadBusy && o.density > 0.7 && rng() < (o.density - 0.6) * 1.5) {
    const free = [6, 10].find((s) => !hits.some((h) => Math.abs(h.step - s) <= 2));
    if (free !== undefined) hits.push({ step: free, mark: "o" });
  }
  hits.sort((a, b) => a.step - b.step);

  const events: StepEvent[] = [];
  let prev = previousVoicing;
  let pushes = false;
  hits.forEach(({ step, mark }, j) => {
    const push = step >= PUSH_STEP;
    const chord = push ? nextBar[0]! : chordAt(bar, step);
    const voiced = voiceChord(chord, key, prev);
    prev = voiced;
    const notes = hushed ? shell(voiced, chord, key) : cooking ? fuller(voiced, chord, key) : voiced;
    if (notes.length === 0) return;
    if (push) pushes = true;
    const next = hits[j + 1]?.step ?? 16;
    const steps = push ? (long ? 6 : 2.5) : long ? Math.min(next - step, 8) - 0.5 : 2.5;
    events.push({ step, notes, steps, velocity: clamp01(((VEL[mark] ?? 0.6) * 0.75 + human(rng)) * soft), strumMs: 4 + rng() * 10 });
  });

  // When the Lead rests, a small top-voice fill where the bar has room.
  const roomAtEnd = !events.some((e) => e.step > 8);
  if (!hushed && !o.leadBusy && roomAtEnd && prev && prev.length > 0 && rng() < (0.15 + o.density * 0.3) * (o.fillScale ?? 1)) {
    const top = prev[prev.length - 1]! + 12;
    const shape = rng() < 0.5 ? [2, 0, -1] : [0, 2, 4];
    [10, 12, 13].forEach((step, i) => events.push({ step, notes: [top + shape[i]!], steps: 1.6, velocity: 0.3 + rng() * 0.1 }));
  }
  return { events, lastVoicing: prev, pushes };
}

// --- Bass -----------------------------------------------------------------------

export interface BassOptions {
  density: number;
  energy: number;
  rng: () => number;
}

/**
 * The bass for one bar, landing where the Groove says (its bass row, else
 * the kick): roots, the fifth on the bar's third hit, and from step 13 on
 * the next bar's root, arriving early with the keys' push. Hushed or sparse,
 * it holds each note to the next; busy, it sometimes leads into the next
 * root by a half step.
 */
export function grooveBass(bar: Bar, nextBar: Bar, key: number, g: Groove, songBar: number, o: BassOptions): StepEvent[] {
  const { rng } = o;
  const sparse = o.density < 0.25;
  const long = sparse || o.energy < HUSHED;
  const up = lift(o.energy, 0.3);
  let hits = hitsOf(bassRow(g, songBar));
  if (sparse) hits = hits.filter((h, i) => i === 0 || h.step >= BASS_LEAD_IN_STEP);
  const nextRoot = bassPitch(chordRootPc(nextBar[0]!, key));
  const events: StepEvent[] = hits.map(({ step, mark }, n) => {
    const leadIn = step >= BASS_LEAD_IN_STEP;
    const chord = leadIn ? nextBar[0]! : chordAt(bar, step);
    const root = bassPitch(chordRootPc(chord, key));
    const note = n === 2 && !leadIn ? root + fifthAbove(chord) : root;
    const next = hits[n + 1]?.step ?? 16;
    const steps = long ? Math.max(1, Math.min(next - step, 8) - 0.5) : 3;
    return { step, notes: [note], steps, velocity: clamp01((0.55 + (VEL[mark] ?? 0.6) * 0.4 + human(rng)) * up) };
  });
  if (!long && o.density > 0.7 && !hits.some((h) => h.step >= BASS_LEAD_IN_STEP) && rng() < o.density - 0.6) {
    events.push({ step: 15, notes: [rng() < 0.5 ? nextRoot - 1 : nextRoot + 1], steps: 1, velocity: clamp01(0.55 * up) });
  }
  return events;
}
