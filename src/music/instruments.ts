/** The sounds each Instrument can take. No Tone import, so settings code can share it. */
export const KEYS_TONES = ["piano", "osiris", "rhodes", "jrhodes", "pad"] as const;
export const LEAD_VOICES = ["flute", "vibes", "harp"] as const;
export const BASS_SOUNDS = ["synth", "electric", "sneakybass"] as const;
export type KeysTone = (typeof KEYS_TONES)[number];
export type LeadVoice = (typeof LEAD_VOICES)[number];
export type BassSound = (typeof BASS_SOUNDS)[number];

/** The band's own sounds when nothing names one. */
export const DEFAULT_KEYS: KeysTone = "piano";
export const DEFAULT_BASS: BassSound = "synth";
export const DEFAULT_LEAD: LeadVoice = "flute";

export const isKeysTone = (v: unknown): v is KeysTone => (KEYS_TONES as readonly unknown[]).includes(v);
export const isLeadVoice = (v: unknown): v is LeadVoice => (LEAD_VOICES as readonly unknown[]).includes(v);
export const isBassSound = (v: unknown): v is BassSound => (BASS_SOUNDS as readonly unknown[]).includes(v);

/**
 * Sounds the band no longer has, and the nearest one it does. Saved settings,
 * shared rooms and the model's output can still name them.
 */
const RETIRED_KEYS: Record<string, KeysTone> = { felt: "osiris" };
const RETIRED_BASS: Record<string, BassSound> = { upright: "sneakybass", pastabass: "electric" };
const RETIRED_LEAD: Record<string, LeadVoice> = { sax: "flute", xylophone: "vibes" };

const lookup = <T>(v: unknown, ok: (x: unknown) => x is T, retired: Record<string, T>): T | undefined =>
  ok(v) ? v : typeof v === "string" && Object.hasOwn(retired, v) ? retired[v] : undefined;

/** A keys sound by name, retired names mapped to their nearest; undefined when unknown. */
export const keysToneOf = (v: unknown) => lookup(v, isKeysTone, RETIRED_KEYS);
/** A bass sound by name, retired names mapped to their nearest; undefined when unknown. */
export const bassSoundOf = (v: unknown) => lookup(v, isBassSound, RETIRED_BASS);
/** A Lead voice by name, retired names mapped to their nearest; undefined when unknown. */
export const leadVoiceOf = (v: unknown) => lookup(v, isLeadVoice, RETIRED_LEAD);
