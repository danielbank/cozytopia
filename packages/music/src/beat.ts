/**
 * The drum kit's shared pieces: its voices, the phrase-end fill, swung
 * sixteenth timing (8th swing) and which kit plays. The rhythm itself comes
 * from the Groove (see groove.ts). Pure and seeded.
 */

/** The kit's voices. On brushes, the snare is a brush slap and the hats are brush strokes. */
export type BeatVoice = "kick" | "snare" | "rim" | "hat" | "openhat" | "ride";
export const BEAT_VOICES: readonly BeatVoice[] = ["kick", "snare", "rim", "hat", "openhat", "ride"];

export interface BeatHit {
  /** Step within the bar, 0–15. */
  step: number;
  voice: BeatVoice;
  velocity: number;
  /** Played this much after the step (a lazy snare). */
  lateMs?: number;
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** The end of a phrase's last bar, rewritten: a few ways to lead into the next phrase. */
export function fillTail(hits: BeatHit[], voices: ReadonlySet<BeatVoice>, rng: () => number, calm: number): BeatHit[] {
  const head = hits.filter((h) => h.step < 12);
  const kept = hits.filter((h) => h.step >= 12 && h.voice !== "kick" && h.voice !== "snare" && h.voice !== "rim");
  const roll: BeatVoice = voices.has("snare") ? "snare" : voices.has("rim") ? "rim" : "kick";
  // Calmer bands lean on the soft open-hat breath (kind 1) and roll more gently.
  const c = clamp01(calm);
  const r = rng();
  const soft = 1 / 3 + c * 0.5;
  const kind = r < soft ? 1 : r < soft + (1 - soft) / 2 ? 0 : 2;
  const tail: BeatHit[] = [];
  if (kind === 0) {
    // A snare roll up into the one, capped lower when calm.
    [12, 13, 14, 15].forEach((s, i) => tail.push({ step: s, voice: roll, velocity: (0.35 + i * 0.13) * (1 - c * 0.35) }));
  } else if (kind === 1) {
    // Kick drops, a backbeat, and an open hat breathing into the next bar.
    tail.push({ step: 12, voice: roll, velocity: 0.85 }, { step: 14, voice: "kick", velocity: 0.7 });
    if (voices.has("hat") || voices.has("openhat")) tail.push({ step: 14, voice: "openhat", velocity: 0.55 });
    tail.push({ step: 15, voice: roll, velocity: 0.35 });
  } else {
    // A stutter: the backbeat, then two quick ghosts.
    tail.push(
      { step: 12, voice: roll, velocity: 0.85 },
      { step: 14, voice: roll, velocity: 0.3 },
      { step: 15, voice: roll, velocity: 0.45 },
    );
    tail.push({ step: 13, voice: "kick", velocity: 0.6 });
  }
  return [...head, ...kept.filter((h) => !tail.some((t) => t.step === h.step && t.voice === h.voice)), ...tail];
}

/**
 * Seconds from the bar's start to a sixteenth step, swung with the band: the
 * offbeat eighth lands at `swing` of the beat (0.5 straight … 0.67 triplet),
 * and each sixteenth in between lands the same proportion through its eighth.
 */
export function stepToSeconds(step: number, bpm: number, swing: number): number {
  const beat = 60 / bpm;
  const beatStart = Math.floor(step / 4) * beat;
  const off = swing * beat; // the offbeat eighth, within the beat
  switch (step % 4) {
    case 0:
      return beatStart;
    case 1:
      return beatStart + swing * off;
    case 2:
      return beatStart + off;
    default:
      return beatStart + off + swing * (beat - off);
  }
}

export type KitChoice = "auto" | "beat" | "brushes";
export const KIT_CHOICES: readonly KitChoice[] = ["auto", "beat", "brushes"];

/** Which kit plays: brushes for ballads and a hushed band, the lo-fi kit otherwise, unless chosen. */
export function kitFor(choice: KitChoice, feel: string, energy: number): "beat" | "brushes" {
  if (choice !== "auto") return choice;
  return feel === "ballad" || energy < 0.3 ? "brushes" : "beat";
}
