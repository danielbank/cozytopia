/** The sounds each Instrument can take. No Tone import, so settings code can share it. */
export const KEYS_TONES = ["rhodes", "felt", "pad", "piano"] as const;
export const LEAD_VOICES = ["vibes", "flute", "sax", "harp", "xylophone"] as const;
export const BASS_SOUNDS = ["upright", "electric", "synth"] as const;
export type KeysTone = (typeof KEYS_TONES)[number];
export type LeadVoice = (typeof LEAD_VOICES)[number];
export type BassSound = (typeof BASS_SOUNDS)[number];

export const isKeysTone = (v: unknown): v is KeysTone => (KEYS_TONES as readonly unknown[]).includes(v);
export const isLeadVoice = (v: unknown): v is LeadVoice => (LEAD_VOICES as readonly unknown[]).includes(v);
export const isBassSound = (v: unknown): v is BassSound => (BASS_SOUNDS as readonly unknown[]).includes(v);
