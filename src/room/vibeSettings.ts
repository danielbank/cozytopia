/**
 * The Vibe's settings: every value that shapes how a room looks and sounds.
 *
 * Two layers make the room: what the program set (its statements, as they
 * arrive) and what you set by hand on the back of the request slip. Hand
 * settings win. A new room clears them; a change that only touches some
 * settings drops just the hand settings it names.
 *
 * Pure data and functions (no React, no audio), so all of it is unit-tested.
 */

import type { BedName } from "@/music/beds";
import type { PartName } from "@/music/engine";
import { BASS_SOUNDS, KEYS_TONES, LEAD_VOICES, isBassSound, isKeysTone, isLeadVoice, type BassSound, type KeysTone, type LeadVoice } from "@/music/instruments";
import { KIT_CHOICES, sanitizeBeat, type BeatGrid, type KitChoice } from "@/music/beat";
import { EXPRESSION_DEFAULTS } from "@/music/expression";
import { INTERVALS, type Bar, type Chord, type Quality } from "@/music/chords";
import type { LampKind } from "./store";

export const PART_NAMES: readonly PartName[] = ["keys", "bass", "drums", "lead"];
export const BED_NAMES: readonly BedName[] = ["rain", "crackle", "fireplace", "wind"];
export const LAMP_KINDS: readonly LampKind[] = ["warm", "cool", "candle"];
export { BASS_SOUNDS, KEYS_TONES, LEAD_VOICES };

interface LampSetting {
  kind: LampKind;
  /** 0 = off. */
  level: number;
}

export interface VibeSettings {
  /** 0–24. */
  hour: number;
  rain: number;
  snow: number;
  /** −1 (left) … 1 (right). */
  wind: number;
  /** By the lamp's name in the room. */
  lamps: Record<string, LampSetting>;
  /** How much a marked prop steams (a teacup), by its name in the room; 0 = none. */
  steam: Record<string, number>;
  standard: string;
  bpm: number;
  warmth: number;
  density: number;
  leadVoice: LeadVoice;
  bassSound: BassSound;
  parts: Record<PartName, boolean>;
  mix: Record<PartName, number>;
  beds: Record<BedName, number>;
  /** "Stay on this song": the radio doesn't move on by itself. */
  stay: boolean;
  /** How the band plays, each 0–1 (see `EXPRESSION_DEFAULTS` in the music engine). */
  swing: number;
  laidBack: number;
  intensity: number;
  /** Hold the intensity flat instead of building and settling through each song. */
  steady: boolean;
  leadTalk: number;
  leadRoam: number;
  room: number;
  wobble: number;
  /** 0 lively … 1 deep focus: how often something new happens in the band. */
  focus: number;
  keysTone: KeysTone;
  /** The drum grid; null plays the built-in grid for the song's feel. */
  beat: BeatGrid | null;
  /** Which kit plays the grid; auto picks brushes for ballads and a hushed band. */
  kit: KitChoice;
  /** Pinned Substitutions, by `pinKey(standard, bar)`. Only ever set by hand. */
  pins: Record<string, Bar>;
}

/** Hand settings: any subset, at any depth (one part, one bed, one lamp). */
export interface HandSettings {
  hour?: number;
  rain?: number;
  snow?: number;
  wind?: number;
  lamps?: Record<string, LampSetting>;
  steam?: Record<string, number>;
  standard?: string;
  bpm?: number;
  warmth?: number;
  density?: number;
  leadVoice?: LeadVoice;
  bassSound?: BassSound;
  parts?: Partial<Record<PartName, boolean>>;
  mix?: Partial<Record<PartName, number>>;
  beds?: Partial<Record<BedName, number>>;
  stay?: boolean;
  swing?: number;
  laidBack?: number;
  intensity?: number;
  steady?: boolean;
  leadTalk?: number;
  leadRoam?: number;
  room?: number;
  wobble?: number;
  focus?: number;
  keysTone?: KeysTone;
  beat?: BeatGrid;
  kit?: KitChoice;
  pins?: Record<string, Bar>;
}

/** How much a cup the room marks steams when no statement or hand setting says otherwise. */
export const DEFAULT_STEAM = 0.7;

/** How much a marked cup steams: its program or hand setting, or the default (cups steam unless told not to). */
export function steamLevel(v: Pick<VibeSettings, "steam">, name: string): number {
  const l = v.steam?.[name];
  return typeof l === "number" && Number.isFinite(l) ? l : DEFAULT_STEAM;
}

/** "desk" → "desk lamp", but a lamp already called "Lamp" (or "floor lamp") isn't "Lamp lamp". */
export const lampLabel = (name: string) => (/lamp$/i.test(name.trim()) ? name : `${name} lamp`);

/** A lamp's level when it's switched on by hand (the slip's toggle, or a click on it in the room). */
export const LAMP_ON = 0.8;

/** The hand change that switches a marked lamp: on at the usual level (in its own kind), or off. */
export function lampToggled(v: Pick<VibeSettings, "lamps">, name: string, markKind: LampKind): HandSettings {
  const lamp = v.lamps[name] ?? { kind: markKind, level: 0 };
  return { lamps: { [name]: { kind: lamp.kind, level: lamp.level > 0.01 ? 0 : LAMP_ON } } };
}

/** The hand change that stops a marked cup steaming, or starts it again at the usual level. */
export function steamToggled(v: Pick<VibeSettings, "steam">, name: string): HandSettings {
  return { steam: { [name]: steamLevel(v, name) > 0.01 ? 0 : DEFAULT_STEAM } };
}

/** A room before any statement arrives: daylight, still air, nobody playing. */
export const EMPTY_ROOM: VibeSettings = {
  hour: 12,
  rain: 0,
  snow: 0,
  wind: 0.2,
  lamps: {},
  steam: {},
  /** No song yet: the band keeps whatever it's playing until a Track names one. */
  standard: "",
  bpm: 74,
  warmth: 0.45,
  density: 0.4,
  leadVoice: "vibes",
  bassSound: "upright",
  parts: { keys: false, bass: false, drums: false, lead: false },
  mix: { keys: 0.75, bass: 0.75, drums: 0.75, lead: 0.75 },
  beds: { rain: 0, crackle: 0, fireplace: 0, wind: 0 },
  stay: false,
  ...EXPRESSION_DEFAULTS,
  keysTone: "pad",
  beat: null,
  kit: "auto",
  pins: {},
};

const RANGES = {
  hour: [0, 24],
  rain: [0, 1],
  snow: [0, 1],
  wind: [-1, 1],
  bpm: [56, 100],
  warmth: [0, 1],
  density: [0, 1],
  level: [0, 1],
  swing: [0, 1],
  laidBack: [0, 1],
  intensity: [0, 1],
  leadTalk: [0, 1],
  leadRoam: [0, 1],
  room: [0, 1],
  wobble: [0, 1],
  focus: [0, 1],
} as const;

const clamp = (n: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, n));

/** The room as you hear and see it: the program's settings with yours on top. */
export function effectiveSettings(program: VibeSettings, hand: HandSettings): VibeSettings {
  return {
    ...program,
    ...pickScalars(hand),
    lamps: { ...program.lamps, ...hand.lamps },
    steam: { ...program.steam, ...hand.steam },
    parts: { ...program.parts, ...hand.parts },
    mix: { ...program.mix, ...hand.mix },
    beds: { ...program.beds, ...hand.beds },
    pins: { ...program.pins, ...hand.pins },
  };
}

/** The band's style dials, all 0–1. */
const STYLE_DIALS = ["swing", "laidBack", "intensity", "leadTalk", "leadRoam", "room", "wobble", "focus"] as const;

const SCALARS = ["hour", "rain", "snow", "wind", "standard", "bpm", "warmth", "density", "leadVoice", "bassSound", "stay", ...STYLE_DIALS, "steady", "keysTone", "beat", "kit"] as const;
const GROUPS = ["lamps", "steam", "parts", "mix", "beds", "pins"] as const;

function pickScalars(h: HandSettings): Partial<VibeSettings> {
  const out: Record<string, unknown> = {};
  for (const k of SCALARS) if (h[k] !== undefined) out[k] = h[k];
  return out as Partial<VibeSettings>;
}

/** Merge one hand change into the hand settings (groups merge per key). */
export function mergeHand(hand: HandSettings, patch: HandSettings): HandSettings {
  // A patch's scalars come from HandSettings, so they're hand-shaped (a beat is never null here).
  const out: HandSettings = { ...hand, ...(pickScalars(patch) as HandSettings) };
  for (const g of GROUPS) {
    if (patch[g]) (out as Record<string, unknown>)[g] = { ...(hand[g] ?? {}), ...patch[g] };
  }
  return out;
}

/**
 * A setting's name for precedence: a scalar ("bpm") or one member of a group
 * ("beds.rain", "parts.keys", "lamps.desk", "steam.teacup"). A bare group ("beds") names all
 * of it.
 */
type SettingPath = string;

export type RoomChange = { kind: "new-room" } | { kind: "patch"; names: readonly SettingPath[] };

/**
 * What's left of your hand settings after the room changes. A new room
 * clears them all; a patch drops only the ones it names, so everything else
 * you set stays exactly as you left it.
 */
export function reconcileHand(hand: HandSettings, change: RoomChange): HandSettings {
  if (change.kind === "new-room") return {};
  const out: HandSettings = { ...hand };
  for (const path of change.names) {
    const [head, member] = path.split(".", 2) as [string, string | undefined];
    if ((SCALARS as readonly string[]).includes(head)) {
      delete (out as Record<string, unknown>)[head];
    } else if ((GROUPS as readonly string[]).includes(head)) {
      const g = head as (typeof GROUPS)[number];
      if (!member) delete out[g];
      else if (out[g] && member in (out[g] as object)) {
        const rest = { ...(out[g] as Record<string, unknown>) };
        delete rest[member];
        if (Object.keys(rest).length) (out as Record<string, unknown>)[g] = rest;
        else delete out[g];
      }
    }
  }
  return out;
}

export const isEmptyHand = (h: HandSettings) => Object.keys(h).length === 0;

/**
 * Hand settings from storage (or anywhere untrusted): unknown keys dropped,
 * numbers clamped. `streaming` is for a program still being written, where a
 * lamp's kind may be half a word.
 */
export function sanitizeHand(raw: unknown, { streaming = false } = {}): HandSettings {
  if (!raw || typeof raw !== "object") return {};
  const r = raw as Record<string, unknown>;
  const out: HandSettings = {};
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  for (const k of ["hour", "rain", "snow", "wind", "bpm", "warmth", "density", ...STYLE_DIALS] as const) {
    const v = num(r[k]);
    if (v !== undefined) out[k] = clamp(v, RANGES[k]);
  }
  if (typeof r.standard === "string" && r.standard.length <= 64) out.standard = r.standard;
  if (isLeadVoice(r.leadVoice)) out.leadVoice = r.leadVoice;
  if (isBassSound(r.bassSound)) out.bassSound = r.bassSound;
  if (typeof r.stay === "boolean") out.stay = r.stay;
  if (typeof r.steady === "boolean") out.steady = r.steady;
  if (isKeysTone(r.keysTone)) out.keysTone = r.keysTone;
  // A grid still streaming in keeps the rows written so far.
  const beat = sanitizeBeat(r.beat);
  if (beat) out.beat = beat;
  if (KIT_CHOICES.includes(r.kit as KitChoice)) out.kit = r.kit as KitChoice;
  const group = <K extends string, V>(v: unknown, keys: readonly K[] | null, ok: (x: unknown) => V | undefined) => {
    if (!v || typeof v !== "object") return undefined;
    const g: Record<string, V> = {};
    for (const [key, val] of Object.entries(v as Record<string, unknown>).slice(0, 32)) {
      if (keys && !keys.includes(key as K)) continue;
      if (!keys && (key.length === 0 || key.length > 40)) continue;
      const x = ok(val);
      if (x !== undefined) g[key] = x;
    }
    return Object.keys(g).length ? g : undefined;
  };
  const level = (v: unknown) => (num(v) === undefined ? undefined : clamp(num(v)!, RANGES.level));
  const parts = group(r.parts, PART_NAMES, (v) => (typeof v === "boolean" ? v : undefined));
  const mix = group(r.mix, PART_NAMES, level);
  const beds = group(r.beds, BED_NAMES, level);
  const lamps = group(r.lamps, null, (v) => {
    const l = v as Partial<LampSetting> | null;
    if (!l || typeof l !== "object" || level(l.level) === undefined) return undefined;
    if (LAMP_KINDS.includes(l.kind as LampKind)) return { kind: l.kind as LampKind, level: level(l.level)! };
    // Mid-stream a kind can be half-written ("wa" before "warm"): the lamp
    // lights now as a warm one and takes its kind when the word is done.
    // Stored settings with a bad kind are dropped.
    return streaming ? { kind: "warm" as const, level: level(l.level)! } : undefined;
  });
  if (parts) out.parts = parts;
  if (mix) out.mix = mix;
  if (beds) out.beds = beds;
  if (lamps) out.lamps = lamps;
  const steam = group(r.steam, null, level);
  if (steam) out.steam = steam;
  const pins = group(r.pins, null, sanitizePinnedBar);
  const goodPins = pins && Object.fromEntries(Object.entries(pins).filter(([k]) => PIN_KEY.test(k)));
  if (goodPins && Object.keys(goodPins).length) out.pins = goodPins;
  return out;
}

/** "autumn-leaves#5": a Standard id and a 0-based bar. */
const PIN_KEY = /^[a-z0-9-]{1,48}#\d{1,3}$/;

/** A pinned bar from storage: one or two chords, each a degree 0–11 and a known quality. */
function sanitizePinnedBar(v: unknown): Bar | undefined {
  if (!Array.isArray(v) || v.length < 1 || v.length > 2) return undefined;
  const chords: Chord[] = [];
  for (const c of v) {
    const x = c as Partial<Chord> | null;
    if (!x || typeof x.degree !== "number" || !Number.isInteger(x.degree) || x.degree < 0 || x.degree > 11) return undefined;
    if (!(typeof x.quality === "string" && x.quality in INTERVALS)) return undefined;
    chords.push({ degree: x.degree, quality: x.quality as Quality });
  }
  return chords;
}

const pct = (n: number) => `${Math.round(n * 100)}%`;

/** A short description of the room's settings for the model's context (`cups`: the steaming props the room marks). */
export function vibeContext(v: VibeSettings, hand: HandSettings, cups: readonly string[] = Object.keys(v.steam ?? {})): string {
  const playing = PART_NAMES.filter((p) => v.parts[p]);
  const beds = BED_NAMES.filter((b) => v.beds[b] > 0.01).map((b) => `${b} ${pct(v.beds[b])}`);
  const lamps = Object.entries(v.lamps).filter(([, l]) => l.level > 0.01).map(([n, l]) => `${n} (${l.kind})`);
  const steaming = cups.filter((n) => steamLevel(v, n) > 0.01);
  const lines = [
    "Current room settings:",
    `- hour ${v.hour.toFixed(1)}, rain ${pct(v.rain)}, snow ${pct(v.snow)}, wind ${v.wind.toFixed(2)}`,
    `- lamps on: ${lamps.join(", ") || "none"}`,
    `- steam: ${steaming.join(", ") || "none"}`,
    `- music: ${v.standard || "no song yet"} at ${Math.round(v.bpm)} bpm; playing: ${playing.join(", ") || "nobody"}${v.parts.lead ? ` (lead on ${v.leadVoice})` : ""}`,
    `- drums: ${v.beat ? `a ${v.beat.bars}-bar Beat (${v.beat.rows.map((r) => r.voice).join(", ")})` : "the song's own grid"} on the ${v.kit === "auto" ? "auto" : v.kit} kit`,
    `- band: intensity ${pct(v.intensity)}${v.steady ? " (steady)" : " (builds and settles)"}, swing ${pct(v.swing)}, laid back ${pct(v.laidBack)}, lead chatty ${pct(v.leadTalk)} / wandering ${pct(v.leadRoam)}, room ${pct(v.room)}, tape wobble ${pct(v.wobble)}, focus ${pct(v.focus)} (0 lively, 100 deep focus), keys ${v.keysTone}, bass ${v.bassSound}${v.stay ? "; staying on this song" : ""}`,
    `- ambience: ${beds.join(", ") || "none"}`,
  ];
  if (!isEmptyHand(hand)) lines.push(`- set by hand (keep unless asked): ${Object.keys(hand).join(", ")}`);
  return lines.join("\n");
}
