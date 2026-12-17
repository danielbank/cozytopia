/**
 * PROTOTYPE (Jam): the listener's own Instrument, played from the keyboard.
 *
 * Every press is a struck note that decays by itself (a terminal sends no key
 * releases). With the pedal up a note is damped when a later one starts (a
 * chord pressed together, within 40 ms, rings together) or after about a beat;
 * with the pedal down it rings its whole decay, until struck again. Lifting
 * the pedal damps everything ringing. The wobble is a tremolo on the Rhodes and the vibes, a
 * gentle vibrato on the piano and the harp.
 *
 * Notes play at the audio clock's now, not Tone's look-ahead, so a press
 * sounds as soon as it arrives.
 */

import * as Tone from "tone";
import { SAMPLE_NOTES } from "./sampleMaps";

export const JAM_VOICES = ["rhodes", "piano", "vibes", "harp"] as const;
export type JamVoice = (typeof JAM_VOICES)[number];

export interface JamSettings {
  voice: JamVoice;
  wobble: boolean;
  pedal: boolean;
  /** 0–1, apart from the band's volume. */
  level: number;
}

export const JAM_DEFAULTS: JamSettings = { voice: "rhodes", wobble: false, pedal: false, level: 0.75 };

/** Something that can start and stop single notes. */
interface Struck {
  attack(note: string, time: number, velocity: number): void;
  release(note: string, time: number): void;
  releaseAll(time: number): void;
  ready(): boolean;
  output: Tone.ToneAudioNode;
  dispose(): void;
}

const SAMPLED: Record<Exclude<JamVoice, "vibes">, { dir: keyof typeof SAMPLE_NOTES; db: number; release: number }> = {
  rhodes: { dir: "jrhodes", db: -6, release: 0.5 },
  piano: { dir: "piano", db: -10, release: 0.4 },
  harp: { dir: "harp", db: -12, release: 0.8 },
};

function sampled(voice: Exclude<JamVoice, "vibes">): Struck {
  const { dir, db, release } = SAMPLED[voice];
  const ext = typeof Audio !== "undefined" && new Audio().canPlayType('audio/webm; codecs="opus"') !== "" ? "webm" : "m4a";
  const urls = Object.fromEntries(SAMPLE_NOTES[dir].map((n) => [n, `${n.replace("#", "s")}.${ext}`]));
  let loaded = false;
  const sampler = new Tone.Sampler({
    urls,
    baseUrl: `/instruments/${dir}/`,
    release,
    volume: db,
    onload: () => {
      loaded = true;
    },
    onerror: () => {},
  });
  return {
    attack: (n, t, v) => loaded && sampler.triggerAttack(n, t, v),
    release: (n, t) => loaded && sampler.triggerRelease(n, t),
    releaseAll: (t) => sampler.releaseAll(t),
    ready: () => loaded,
    output: sampler,
    dispose: () => sampler.dispose(),
  };
}

function vibes(): Struck {
  // The engine's vibraphone without its motor: the wobble key is the motor.
  const synth = new Tone.PolySynth(Tone.FMSynth, {
    harmonicity: 4,
    modulationIndex: 7,
    oscillator: { type: "sine" },
    modulation: { type: "sine" },
    envelope: { attack: 0.001, decay: 4, decayCurve: "linear", sustain: 0, release: 0.6 },
    modulationEnvelope: { attack: 0.001, decay: 0.25, sustain: 0.02, release: 0.3 },
    volume: -8,
  });
  synth.maxPolyphony = 24;
  return {
    attack: (n, t, v) => synth.triggerAttack(n, t, v),
    release: (n, t) => synth.triggerRelease(n, t),
    releaseAll: (t) => synth.releaseAll(t),
    ready: () => true,
    output: synth,
    dispose: () => synth.dispose(),
  };
}

export interface Jam {
  /** Play these MIDI notes now. `beat` is the band's beat in seconds (how long an unpedalled note rings). */
  play(midi: number[], beat: number): void;
  set(patch: Partial<JamSettings>): void;
  settings(): JamSettings;
  /** Whether the chosen voice has its samples. */
  ready(): boolean;
  /** Damp everything ringing. */
  hush(): void;
  output: Tone.ToneAudioNode;
  dispose(): void;
}

/**
 * The Jam stands out from the band: at the Lead's level it was lost under it
 * (Dec 16, by ear and meter: 20 dB under the band's peak). 0.75 → +12 dB.
 */
const LIFT = Tone.dbToGain(12);

export function createJam(): Jam {
  let settings: JamSettings = { ...JAM_DEFAULTS };
  const level = new Tone.Gain(settings.level * LIFT);
  const tremolo = new Tone.Tremolo({ frequency: 5.2, depth: 0.45 }).start();
  const vibrato = new Tone.Vibrato({ frequency: 5.5, depth: 0.07 });
  tremolo.connect(vibrato);
  vibrato.connect(level);
  const voices = new Map<JamVoice, Struck>();
  const voiceFor = (v: JamVoice) => {
    let s = voices.get(v);
    if (!s) {
      s = v === "vibes" ? vibes() : sampled(v);
      s.output.connect(tremolo);
      voices.set(v, s);
    }
    return s;
  };
  const applyWobble = () => {
    const trem = settings.wobble && (settings.voice === "rhodes" || settings.voice === "vibes");
    const vib = settings.wobble && !trem;
    tremolo.wet.value = trem ? 1 : 0;
    vibrato.wet.value = vib ? 1 : 0;
  };
  voiceFor(settings.voice);
  applyWobble();

  // Notes ringing, when each started, and the timer that damps it.
  const ringing = new Map<string, { voice: Struck; at: number; timer: ReturnType<typeof setTimeout> }>();
  const damp = (note: string, at: number) => {
    const r = ringing.get(note);
    if (!r) return;
    clearTimeout(r.timer);
    r.voice.release(note, at);
    ringing.delete(note);
  };

  return {
    play(midi, beat) {
      const now = Tone.immediate();
      const voice = voiceFor(settings.voice);
      if (!settings.pedal) {
        for (const [note, r] of ringing) if (now - r.at > 0.04) damp(note, now);
      }
      for (const m of midi) {
        const note = Tone.Frequency(m, "midi").toNote();
        const velocity = 0.72 + Math.random() * 0.12;
        damp(note, now);
        try {
          voice.attack(note, now, velocity);
        } catch {
          continue;
        }
        // Pedal down: rings through its decay, released late so a sampler voice
        // frees itself. Either way the timer is the strike's own, so striking
        // the note again (damp, above) cancels it.
        const ms = settings.pedal ? 8000 : Math.max(0.35, beat * 1.2) * 1000;
        const timer = setTimeout(() => damp(note, Tone.immediate()), ms);
        ringing.set(note, { voice, at: now, timer });
      }
    },
    set(patch) {
      const was = settings;
      settings = { ...settings, ...patch };
      if (settings.voice !== was.voice) voiceFor(settings.voice);
      if (settings.level !== was.level) level.gain.rampTo(settings.level * LIFT, 0.05);
      if (settings.wobble !== was.wobble || settings.voice !== was.voice) applyWobble();
      // Lifting the pedal damps everything ringing.
      if (was.pedal && !settings.pedal) {
        const now = Tone.immediate();
        for (const note of [...ringing.keys()]) damp(note, now);
        for (const v of voices.values()) v.releaseAll(now);
      }
    },
    settings: () => settings,
    ready: () => voiceFor(settings.voice).ready(),
    hush() {
      const now = Tone.immediate();
      for (const note of [...ringing.keys()]) damp(note, now);
      for (const v of voices.values()) v.releaseAll(now);
    },
    output: level,
    dispose() {
      for (const r of ringing.values()) clearTimeout(r.timer);
      for (const v of voices.values()) v.dispose();
      [tremolo, vibrato, level].forEach((n) => n.dispose());
    },
  };
}
