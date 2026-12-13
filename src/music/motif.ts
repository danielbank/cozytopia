/**
 * The Lead's melody: a short Motif (written by the model, or rolled here)
 * developed across a Chorus in phrases, the way a player would:
 *
 *   statement → answer → (lay out) → development … → turnaround fill
 *
 * Development moves the Motif by scale step to fit each chord (sequence),
 * inverts it, displaces it rhythmically, fragments it, and lands long or
 * strong notes on chord tones (guide tones). A dynamic and register arc runs
 * over the Chorus. Randomness lives here, seeded; the Motif supplies character.
 */

import { barSegments, type NoteEvent } from "./theory";
import { chordTones, mod12, type Bar } from "./chords";
import type { Mood } from "./standards";

/**
 * Scale degrees are 1-based in the key (1 = tonic, 8 = octave, 0 or negative
 * go below). `null` is a rest. Durations are in swung-eighth slots.
 */
export interface Motif {
  degrees: readonly (number | null)[];
  durations: readonly number[];
}

const MAX_MOTIF_SLOTS = 16;

/** Clamp a Motif to something playable, or return null if it's unusable. */
export function sanitizeMotif(m: Partial<Motif> | null | undefined): Motif | null {
  if (!m?.degrees || !m.durations) return null;
  const n = Math.min(m.degrees.length, m.durations.length, 12);
  const degrees: (number | null)[] = [];
  const durations: number[] = [];
  let total = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.max(0.5, Math.min(8, Number(m.durations[i]) || 1));
    if (total + d > MAX_MOTIF_SLOTS) break;
    const deg = m.degrees[i];
    degrees.push(deg === null || deg === undefined ? null : Math.max(-6, Math.min(15, Math.round(deg))));
    durations.push(d);
    total += d;
  }
  return degrees.some((d) => d !== null) ? { degrees, durations } : null;
}

const RHYTHMS: readonly number[][] = [
  [1, 1, 2, 4],
  [2, 1, 1, 2, 2],
  [1, 2, 1, 4],
  [3, 1, 2, 2],
  [1, 1, 1, 1, 4],
  [2, 2, 1, 3],
  [4, 1, 1, 2],
];

/** A random but singable Motif: mostly steps, one leap, ending on a stable tone. */
export function randomMotif(rng: () => number): Motif {
  const durations = RHYTHMS[Math.floor(rng() * RHYTHMS.length)]!;
  let d = [3, 5, 1, 8][Math.floor(rng() * 4)]!;
  const degrees: number[] = [];
  durations.forEach((_, i) => {
    degrees.push(d);
    const leap = i === 1 && rng() < 0.4;
    const step = leap ? (rng() < 0.5 ? 3 : -3) : rng() < 0.5 ? 1 : -1;
    d = Math.max(1, Math.min(10, d + step));
  });
  degrees[degrees.length - 1] = [3, 5, 1][Math.floor(rng() * 3)]!;
  return { degrees, durations };
}

const SCALES: Record<Mood, readonly number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  // Dorian: the minor that sounds like lo-fi rather than a horror film.
  minor: [0, 2, 3, 5, 7, 9, 10],
};

/** Lead range: about D4–C7, folded by octaves. */
const LOW = 62;
const HIGH = 86;

export function degreeToMidi(degree: number, key: number, mood: Mood): number {
  const scale = SCALES[mood];
  const idx = degree - 1;
  const oct = Math.floor(idx / 7);
  const step = ((idx % 7) + 7) % 7;
  // Tonic placed in the F4–E5 octave.
  const tonic = 65 + mod12(key - 5);
  return tonic + scale[step]! + 12 * oct;
}

function fold(n: number): number {
  let p = n;
  while (p < LOW) p += 12;
  while (p > HIGH) p -= 12;
  return p;
}

/** Nearest chord tone to `pitch` (ties go up). */
function nearestChordTone(pitch: number, tones: readonly number[]): number {
  for (let d = 0; d <= 6; d++) {
    if (tones.includes(mod12(pitch + d))) return pitch + d;
    if (tones.includes(mod12(pitch - d))) return pitch - d;
  }
  return pitch;
}

/** A Motif note placed in a phrase, before pitches are realized. */
interface Placed {
  slot: number; // slot within the phrase
  degree: number | null;
  length: number;
}

type Variant = "statement" | "sequence" | "inversion" | "displaced" | "fragment";

function place(m: Motif, start: number, variant: Variant, shift: number): Placed[] {
  let degs = [...m.degrees];
  let durs = [...m.durations];
  if (variant === "inversion") {
    const first = degs.find((d) => d !== null) ?? 1;
    degs = degs.map((d) => (d === null ? null : first - (d - first)));
  }
  if (variant === "fragment") {
    const k = Math.max(2, Math.ceil(degs.length / 2));
    degs = degs.slice(0, k);
    durs = durs.slice(0, k);
  }
  const off = variant === "displaced" ? 1 : 0;
  const out: Placed[] = [];
  let t = start + off;
  degs.forEach((d, i) => {
    out.push({ slot: t, degree: d === null ? null : d + shift, length: durs[i]! });
    t += durs[i]!;
  });
  return out;
}

type Role = "statement" | "answer" | "rest" | "development";

/** How the Lead plays: `talk` 0 sparse … 1 chatty; `roam` 0 close to the tune … 1 wandering. */
export interface LeadStyle {
  talk: number;
  roam: number;
  /** Scales the chance of a turnaround run into the next Chorus (1 = as before Focus). */
  turnaround?: number;
}

const DEFAULT_LEAD_STYLE: LeadStyle = { talk: 0.5, roam: 0.3 };

/**
 * Whether the Lead lays out for a whole Chorus: never the Song's first, never
 * two in a row, otherwise by `chance` (from Focus).
 */
export function leadSitsOut(chorus: number, satOutLast: boolean, chance: number, r: number): boolean {
  return chorus > 0 && !satOutLast && r < chance;
}

/** Eighth-note runs that fill a gap of `from`..`to` slots, stepping toward the next note. */
function chatter(from: Placed, to: Placed | undefined, end: number): Placed[] {
  const start = from.slot + from.length;
  const stop = Math.min(to?.slot ?? end, start + 4);
  if (stop - start < 2 || from.degree === null) return [];
  const target = to?.degree ?? from.degree;
  const dir = target >= from.degree ? 1 : -1;
  const out: Placed[] = [];
  let d = from.degree;
  for (let t = start; t + 1 <= stop; t++) {
    d += dir;
    out.push({ slot: t, degree: d, length: 1 });
  }
  return out;
}

/**
 * Plan the whole Chorus for the Lead. Returns one event list per bar.
 * `leadBusy[i]` tells the keys whether to comp quietly or fill in bar i.
 */
export function planLeadChorus(
  motif: Motif,
  bars: readonly Bar[],
  key: number,
  mood: Mood,
  density: number,
  rng: () => number,
  style: LeadStyle = DEFAULT_LEAD_STYLE,
): { perBar: NoteEvent[][]; leadBusy: boolean[] } {
  const talk = Math.min(1, Math.max(0, style.talk));
  const roam = Math.min(1, Math.max(0, style.roam));
  // Each is 0 at the default style, so the default plays exactly as before.
  const sparse = Math.max(0, 0.5 - talk) * 1.6;
  const chatty = Math.max(0, talk - 0.5) * 1.6;
  const stray = Math.max(0, roam - 0.3) * 0.8;
  const restChance = 0.45 - density * 0.3 + (0.5 - talk) * 0.6;
  const developChance = 0.5 + (roam - 0.3) * 0.7;
  const reach = 2 + (roam - 0.3) * 5;
  const perBar: NoteEvent[][] = bars.map(() => []);
  const leadBusy = bars.map(() => false);
  const phraseLen = bars.length % 4 === 0 ? 4 : 2;
  const phrases = Math.ceil(bars.length / phraseLen);
  const roles: Role[] = [];
  for (let p = 0; p < phrases; p++) {
    if (p === 0) roles.push("statement");
    else if (roles[p - 1] === "statement" && !(sparse > 0 && rng() < sparse)) roles.push("answer");
    else roles.push(rng() < restChance ? "rest" : rng() < developChance ? "development" : "statement");
  }

  for (let p = 0; p < phrases; p++) {
    const role = roles[p]!;
    if (role === "rest") continue;
    const startBar = p * phraseLen;
    const arc = Math.sin(Math.PI * Math.min(1, (p + 0.5) / phrases)); // 0 → 1 → 0 over the Chorus
    const registerShift = Math.round(arc * reach); // scale steps
    const notes: Placed[] = [];
    if (role === "statement") {
      notes.push(...place(motif, 0, "statement", registerShift));
      if (phraseLen === 4 && !(sparse > 0 && rng() < sparse)) notes.push(...place(motif, 8, "sequence", registerShift + (rng() < 0.5 ? 1 : -1)));
    } else if (role === "answer") {
      const v: Variant = rng() < 0.5 ? "inversion" : "displaced";
      notes.push(...place(motif, 0, v, registerShift));
    } else {
      // Development: a fragment climbing by step, then a resolution.
      const climbs = phraseLen === 4 ? 3 : 2;
      const frag = place(motif, 0, "fragment", 0);
      const fragLen = frag.reduce((s, n) => s + n.length, 0);
      const gap = Math.max(fragLen, 4);
      for (let c = 0; c < climbs; c++) {
        notes.push(...place(motif, c * gap, "fragment", registerShift + c));
      }
    }
    // Wandering: notes step away from the Motif.
    if (stray > 0) {
      for (const n of notes) if (n.degree !== null && rng() < stray) n.degree += (rng() < 0.5 ? -1 : 1) * (rng() < 0.5 ? 1 : 2);
    }
    // Chatty: eighth-note runs into the gaps between ideas.
    if (chatty > 0) {
      notes.sort((a, b) => a.slot - b.slot);
      const runs = notes.flatMap((n, i) => (rng() < chatty ? chatter(n, notes[i + 1], phraseLen * 8 - 8) : []));
      notes.push(...runs);
      notes.sort((a, b) => a.slot - b.slot);
    }
    // Leave the phrase's last bar for a held guide tone, unless notes reach it.
    const lastNoteEnd = Math.max(...notes.map((n) => n.slot + n.length));
    const phraseSlots = phraseLen * 8;
    if (lastNoteEnd < phraseSlots - 4) {
      const lastDeg = [...notes].reverse().find((n) => n.degree !== null)?.degree ?? 3;
      notes.push({ slot: Math.max(lastNoteEnd, phraseSlots - 8), degree: lastDeg, length: 6 });
    }

    // Realize pitches and fit them to the chords.
    for (const n of notes) {
      if (n.degree === null || n.slot >= phraseSlots) continue;
      const barIdx = startBar + Math.floor(n.slot / 8);
      if (barIdx >= bars.length) continue;
      const slotInBar = n.slot % 8;
      const seg = barSegments(bars[barIdx]!).filter((s) => s.slot <= slotInBar).pop()!;
      let pitch = fold(degreeToMidi(n.degree, key, mood));
      const strong = slotInBar === 0 || slotInBar === 4 || n.length >= 2;
      if (strong) pitch = fold(nearestChordTone(pitch, chordTones(seg.chord, key)));
      const accent = n.slot === notes[0]!.slot ? 0.08 : 0;
      perBar[barIdx]!.push({
        slot: slotInBar,
        notes: [pitch],
        length: Math.min(n.length, phraseSlots - n.slot) - 0.15,
        velocity: Math.min(0.9, 0.38 + arc * 0.25 + accent + rng() * 0.06),
      });
      leadBusy[barIdx] = true;
    }
  }

  // Turnaround fill into the next Chorus: a quick scale run up to the 3rd of bar 1.
  const last = bars.length - 1;
  if (roles[roles.length - 1] !== "rest" && rng() < (0.4 + density * 0.4 + (talk - 0.5) * 0.6) * (style.turnaround ?? 1) && perBar[last]!.every((e) => e.slot < 4)) {
    const target = fold(nearestChordTone(degreeToMidi(3, key, mood), chordTones(bars[0]![0]!, key)));
    for (let k = 0; k < 4; k++) {
      perBar[last]!.push({
        slot: 4 + k,
        notes: [fold(nearestScale(target - (4 - k) * 2, key, mood))],
        length: 0.9,
        velocity: 0.35 + k * 0.05,
      });
    }
    leadBusy[last] = true;
  }
  // Keep notes within a bar from overlapping (monophonic lead).
  perBar.forEach((evs) => evs.sort((a, b) => a.slot - b.slot));
  return { perBar, leadBusy };
}

function nearestScale(pitch: number, key: number, mood: Mood): number {
  const scale = SCALES[mood].map((s) => mod12(s + key));
  return nearestChordTone(pitch, scale);
}
