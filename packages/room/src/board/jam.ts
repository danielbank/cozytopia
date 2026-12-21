/**
 * The Jam sticky's rules, apart from React and the engine: which key press
 * does what, how many keys a sticky can draw, and how the controls step.
 * The layout and the lights themselves are the Station's too, in
 * `@cozytopia/music/jam-keys`.
 */

import { JAM_LAYOUT } from "@cozytopia/music/jam-keys";
import type { BoardSticky } from "./model";

const JAM_VOICES = ["rhodes", "piano", "vibes", "harp"] as const;
type JamVoice = (typeof JAM_VOICES)[number];

/** How the Jam sounds: the engine's settings plus the octave, which the keys apply. */
export interface JamSound {
  voice: JamVoice;
  pedal: boolean;
  wobble: boolean;
  /** −2 to 2. */
  octave: number;
  /** 0–1, apart from the band's volume. */
  level: number;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export const JAM_DEFAULTS: JamSound = { voice: "rhodes", pedal: false, wobble: false, octave: 0, level: 0.75 };

/**
 * What a Jam sticky's record carries as its `text`. Readers that know the
 * kind ignore it; an older one shows it in place of an empty Note.
 */
export const JAM_TEXT = "🎹 Jam: play along with the band on cozytopia.app";

/** A stored Jam's sound: anything missing or unreadable takes the default, so `{"kind":"jam"}` alone is a Jam. */
export function sanitizeJam(raw: unknown): JamSound {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const n = (v: unknown) => typeof v === "number" && Number.isFinite(v);
  return {
    voice: JAM_VOICES.includes(r.voice as JamVoice) ? (r.voice as JamVoice) : JAM_DEFAULTS.voice,
    pedal: typeof r.pedal === "boolean" ? r.pedal : JAM_DEFAULTS.pedal,
    wobble: typeof r.wobble === "boolean" ? r.wobble : JAM_DEFAULTS.wobble,
    octave: n(r.octave) ? clamp(Math.round(r.octave as number), -2, 2) : JAM_DEFAULTS.octave,
    level: n(r.level) ? Math.round(clamp(r.level as number, 0, 1) * 100) / 100 : JAM_DEFAULTS.level,
  };
}

export type JamControl = "voice" | "pedal" | "wobble" | "octave-down" | "octave-up" | "quieter" | "louder";

/** The physical key (`KeyboardEvent.code`) each layout key sits on, so any keyboard layout plays the same notes. */
const codeOf = (key: string) => (key === ";" ? "Semicolon" : key === "'" ? "Quote" : `Key${key.toUpperCase()}`);
const NOTE_BY_CODE = new Map([...JAM_LAYOUT.white, ...JAM_LAYOUT.black].map(([key]) => [codeOf(key), key]));
const CONTROL_BY_CODE = new Map<string, JamControl>([
  ["KeyZ", "voice"],
  ["Space", "pedal"],
  ["KeyX", "wobble"],
  ["KeyN", "octave-down"],
  ["KeyM", "octave-up"],
  ["Comma", "quieter"],
  ["Period", "louder"],
]);

type KeyPress = Pick<KeyboardEvent, "code" | "shiftKey" | "repeat" | "isComposing" | "keyCode" | "metaKey" | "ctrlKey" | "altKey">;

/**
 * What a key press does while the Jam listens: a note (its layout key, and
 * Shift for the octave up), a control, or `held` for a Jam key repeating
 * (taken, but nothing more). Null: not the Jam's, so the page keeps it
 * (shortcuts with a modifier, IME composing, Escape, Tab, other letters).
 */
export function jamKey(e: KeyPress): { note: string; shift: boolean } | { control: JamControl } | { held: true } | null {
  if (e.isComposing || e.keyCode === 229 || e.metaKey || e.ctrlKey || e.altKey) return null;
  const note = NOTE_BY_CODE.get(e.code);
  const control = CONTROL_BY_CODE.get(e.code);
  if (!note && !control) return null;
  if (e.repeat) return { held: true };
  return note ? { note, shift: e.shiftKey } : { control: control! };
}

/** The narrowest a white key is drawn, in CSS px at the sticky's own size. */
const MIN_WHITE_PX = 24;
const GAP_PX = 2;

/**
 * The keys a piano `width` px wide draws: never a white key under
 * MIN_WHITE_PX, so a narrow one drops its top keys (their computer keys still
 * play). At least three white keys, and only the black keys between two drawn
 * white ones.
 */
export function keysDrawn(width: number): Pick<typeof JAM_LAYOUT, "white" | "black"> {
  const fit = Math.max(3, Math.floor((width + GAP_PX) / (MIN_WHITE_PX + GAP_PX)));
  const white = JAM_LAYOUT.white.slice(0, fit);
  return { white, black: JAM_LAYOUT.black.filter(([, , left]) => left < white.length - 1) };
}

/** A control applied to how the Jam sounds. */
export function stepJam(s: JamSound, control: JamControl): JamSound {
  switch (control) {
    case "voice":
      return { ...s, voice: JAM_VOICES[(JAM_VOICES.indexOf(s.voice) + 1) % JAM_VOICES.length]! };
    case "pedal":
      return { ...s, pedal: !s.pedal };
    case "wobble":
      return { ...s, wobble: !s.wobble };
    case "octave-down":
    case "octave-up":
      return { ...s, octave: clamp(s.octave + (control === "octave-up" ? 1 : -1), -2, 2) };
    case "quieter":
    case "louder":
      return { ...s, level: Math.round(clamp(s.level + (control === "louder" ? 0.1 : -0.1), 0, 1) * 100) / 100 };
  }
}

/** The Board's Jam sticky, if it has one (a Board has at most one). */
export const onlyJam = (stickies: readonly BoardSticky[]) => stickies.find((s) => s.kind === "jam");
