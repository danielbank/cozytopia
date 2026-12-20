/**
 * The Lead's melody: a short Motif (from the Song sheet, or rolled here)
 * played through a Song's Sections, the way a player would:
 *
 *   Hook (exactly as written) → answer → Hook → answer   in A and A′
 *   a looser variation                                    in B
 *
 * The Hook is the Motif stated exactly, the same notes and rhythm every
 * time. Answers vary it: moved by a scale step (sequence), inverted,
 * displaced or fragmented, with long or strong notes landing on chord tones
 * (guide tones). Over a substituted chord, strong notes land on its 3rd, 7th
 * or new root. Randomness lives here, seeded; the Motif supplies character.
 */

import { barSegments, type NoteEvent } from "./theory";
import { chordTones, guideTones, mod12, type Bar } from "./chords";
import type { LeadRole } from "./arrangement";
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

/** How the Lead plays: `talk` 0 sparse … 1 chatty; `roam` 0 close to the tune … 1 wandering. */
export interface LeadStyle {
  talk: number;
  roam: number;
  /** Scales the chance of a run into the Hook at the end of a B (1 = as often as a chatty player). */
  turnaround?: number;
}

const DEFAULT_LEAD_STYLE: LeadStyle = { talk: 0.5, roam: 0.3 };
/** A solo stretches out: chatty, wandering, busier. */
const SOLO_STYLE: LeadStyle = { talk: 0.95, roam: 0.85 };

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

/** The Hook's velocity: the same every statement, the first note a little stronger. */
const HOOK_VELOCITY = 0.56;

/**
 * The Hook: the Motif exactly as written over two bars, as each bar's notes.
 * No fitting to the chords and no dice, so every statement is identical.
 */
export function hookEvents(motif: Motif, key: number, mood: Mood): [NoteEvent[], NoteEvent[]] {
  const out: [NoteEvent[], NoteEvent[]] = [[], []];
  place(motif, 0, "statement", 0).forEach((n, i) => {
    if (n.degree === null || n.slot >= 16) return;
    out[n.slot < 8 ? 0 : 1].push({
      slot: n.slot % 8,
      notes: [fold(degreeToMidi(n.degree, key, mood))],
      length: Math.min(n.length, 16 - n.slot) - 0.15,
      velocity: HOOK_VELOCITY + (i === 0 ? 0.08 : 0),
    });
  });
  return out;
}

/** What the Lead plays in one bar of a Section. */
export interface LeadBar {
  role: LeadRole;
  /** The Lead stretches out (a solo). */
  solo?: boolean;
  /** The band substituted this bar's chords: strong notes land on the new chords' guide tones and roots. */
  substituted?: boolean;
}

/** The pitch classes a strong note may land on in a bar's chord. */
const strongTones = (chord: Bar[number], key: number, substituted: boolean) =>
  substituted ? guideTones(chord, key, true) : chordTones(chord, key);

/** A strong note: on a beat that carries the bar (1 or 3), or held. */
export const isStrong = (slot: number, length: number) => slot === 0 || slot === 4 || length >= 1.85;

/**
 * Plan the Lead through one Section: one event list per bar. `plan[i]` says
 * what bar i is for (the Hook, an answer, a looser variation, rest).
 * `leadBusy[i]` tells the keys whether to comp quietly or fill in bar i. The
 * Lead never rests through a whole Section that gives it anything to play.
 */
export function planLeadSection(
  motif: Motif,
  bars: readonly Bar[],
  plan: readonly LeadBar[],
  key: number,
  mood: Mood,
  density: number,
  rng: () => number,
  style: LeadStyle = DEFAULT_LEAD_STYLE,
): { perBar: NoteEvent[][]; leadBusy: boolean[] } {
  const perBar: NoteEvent[][] = bars.map(() => []);
  const hook = hookEvents(motif, key, mood);

  // Units: the Hook's two bars, two-bar answers and variations, the Hook's first bar alone.
  const units: { start: number; length: number; role: Exclude<LeadRole, null>; solo: boolean }[] = [];
  for (let i = 0; i < bars.length;) {
    const role = plan[i]?.role ?? null;
    if (role === null) {
      i++;
      continue;
    }
    const pair = role !== "hook-start" && i + 1 < bars.length && plan[i + 1]?.role === role;
    units.push({ start: i, length: pair ? 2 : 1, role, solo: !!plan[i]?.solo });
    i += pair ? 2 : 1;
  }
  const playable = units.filter((u) => u.role === "free" || u.role === "answer");

  units.forEach((u, k) => {
    if (u.role === "hook") {
      for (let b = 0; b < u.length; b++) perBar[u.start + b]!.push(...hook[b]!.map((e) => ({ ...e, notes: [...e.notes] })));
      return;
    }
    if (u.role === "hook-start") {
      // The Hook's first bar closes the Song: its last note rings to the bar's end.
      const first = hook[0].map((e) => ({ ...e, notes: [...e.notes] }));
      const last = first[first.length - 1];
      if (last) last.length = Math.max(last.length, 8 - last.slot - 0.15);
      perBar[u.start]!.push(...first);
      return;
    }
    const st = u.solo ? SOLO_STYLE : style;
    const dens = u.solo ? Math.max(density, 0.8) : density;
    const talk = Math.min(1, Math.max(0, st.talk));
    const roam = Math.min(1, Math.max(0, st.roam));
    const chatty = Math.max(0, talk - 0.5) * 1.6;
    const stray = Math.max(0, roam - 0.3) * 0.8 + (u.role === "free" ? 0.15 : 0);
    const reach = 2 + (roam - 0.3) * 5;
    const slots = u.length * 8;

    // A looser variation may rest a unit, but never every one in the Section.
    if (u.role === "free" && !u.solo) {
      const restChance = Math.max(0, 0.3 - dens * 0.3 + (0.5 - talk) * 0.6);
      const othersPlay =
        playable.some((o) => o !== u && perBar.slice(o.start, o.start + o.length).some((evs) => evs.length > 0)) ||
        playable.indexOf(u) < playable.length - 1;
      if (othersPlay && rng() < restChance) return;
    }

    const arc = Math.sin(Math.PI * Math.min(1, (k + 0.5) / Math.max(1, units.length)));
    const shift = Math.round(arc * reach * (u.role === "free" ? 1 : 0.5));
    const notes: Placed[] = [];
    if (u.role === "answer") {
      const v: Variant = (["inversion", "displaced", "sequence"] as const)[Math.floor(rng() * 3)]!;
      notes.push(...place(motif, 0, v, shift + (v === "sequence" ? (rng() < 0.5 ? 1 : -1) : 0)));
    } else {
      // A looser variation: a fragment climbing by step, or the Motif turned over.
      if (rng() < 0.6) {
        const frag = place(motif, 0, "fragment", 0);
        const fragLen = frag.reduce((sum, n) => sum + n.length, 0);
        const gap = Math.max(fragLen, 4);
        for (let c = 0; c * gap < slots; c++) notes.push(...place(motif, c * gap, "fragment", shift + c));
      } else {
        notes.push(...place(motif, 0, rng() < 0.5 ? "inversion" : "displaced", shift + 1));
      }
    }
    // Wandering: notes step away from the Motif.
    if (stray > 0) {
      for (const n of notes) if (n.degree !== null && rng() < stray) n.degree += (rng() < 0.5 ? -1 : 1) * (rng() < 0.5 ? 1 : 2);
    }
    // Chatty: eighth-note runs into the gaps between ideas.
    if (chatty > 0) {
      notes.sort((a, b) => a.slot - b.slot);
      const runs = notes.flatMap((n, i) => (rng() < chatty ? chatter(n, notes[i + 1], slots) : []));
      notes.push(...runs);
      notes.sort((a, b) => a.slot - b.slot);
    }
    // End on a held guide tone, unless notes already reach the unit's end.
    const lastNoteEnd = Math.max(0, ...notes.filter((n) => n.slot < slots).map((n) => n.slot + n.length));
    if (lastNoteEnd < slots - 4) {
      const lastDeg = [...notes].reverse().find((n) => n.degree !== null)?.degree ?? 3;
      notes.push({ slot: Math.max(lastNoteEnd, slots - 8), degree: lastDeg, length: 6 });
    }

    // Realize pitches and fit them to the chords.
    const firstSlot = notes.find((n) => n.degree !== null)?.slot;
    for (const n of notes) {
      if (n.degree === null || n.slot >= slots) continue;
      const barIdx = u.start + Math.floor(n.slot / 8);
      const slotInBar = n.slot % 8;
      const length = Math.min(n.length, slots - n.slot) - 0.15;
      const seg = barSegments(bars[barIdx]!)
        .filter((x) => x.slot <= slotInBar)
        .pop()!;
      let pitch = fold(degreeToMidi(n.degree, key, mood));
      if (isStrong(slotInBar, length)) pitch = fold(nearestChordTone(pitch, strongTones(seg.chord, key, !!plan[barIdx]?.substituted)));
      perBar[barIdx]!.push({
        slot: slotInBar,
        notes: [pitch],
        length,
        velocity: Math.min(0.9, 0.38 + arc * 0.22 + (n.slot === firstSlot ? 0.08 : 0) + rng() * 0.06),
      });
    }
  });

  // A run up into the Hook at the end of a B.
  const last = bars.length - 1;
  const lastUnit = units[units.length - 1];
  if (
    lastUnit?.role === "free" &&
    lastUnit.start + lastUnit.length - 1 === last &&
    perBar[last]!.every((e) => e.slot < 4) &&
    rng() < (0.4 + density * 0.4 + (style.talk - 0.5) * 0.6) * (style.turnaround ?? 1)
  ) {
    const target = hook[0][0]?.notes[0] ?? fold(degreeToMidi(3, key, mood));
    for (let k = 0; k < 4; k++) {
      perBar[last]!.push({
        slot: 4 + k,
        notes: [fold(nearestScale(target - (4 - k) * 2, key, mood))],
        length: 0.9,
        velocity: 0.35 + k * 0.05,
      });
    }
  }
  // Keep notes within a bar in order (monophonic lead).
  perBar.forEach((evs) => evs.sort((a, b) => a.slot - b.slot));
  return { perBar, leadBusy: perBar.map((evs) => evs.length > 0) };
}

function nearestScale(pitch: number, key: number, mood: Mood): number {
  const scale = SCALES[mood].map((s) => mod12(s + key));
  return nearestChordTone(pitch, scale);
}

/**
 * The chords changed under a planned Section (Colour moved): keep the Lead's
 * rhythm and line, and re-fit its strong notes to the new chords from bar
 * `from` on, as the planner does. Bars before `from`, and the Hook's bars
 * (`plan[i].role`), are left as planned; `plan[i].substituted` fits a bar's
 * strong notes to its guide tones and roots.
 */
export function refitLead(
  perBar: readonly NoteEvent[][],
  bars: readonly Bar[],
  key: number,
  from: number,
  plan: readonly LeadBar[] = [],
): NoteEvent[][] {
  return perBar.map((events, i) => {
    const bar = bars[i];
    const role = plan[i]?.role;
    if (i < from || !bar || role === "hook" || role === "hook-start") return events;
    return events.map((e) => {
      if (!isStrong(e.slot, e.length)) return e;
      const seg = barSegments(bar)
        .filter((s) => s.slot <= e.slot)
        .pop()!;
      return { ...e, notes: e.notes.map((n) => fold(nearestChordTone(n, strongTones(seg.chord, key, !!plan[i]?.substituted)))) };
    });
  });
}
