/**
 * Instrument voices. Synthesized: three keys timbres (rhodes, felt, pad), two
 * Leads (vibes, flute) and the synth bass. Sampled, from CC0 recordings in
 * `public/instruments/` (see scripts/instrument-samples.ts): piano, an upright
 * and an electric bass, and sax, harp and xylophone Leads. A sampled voice
 * downloads only when it's chosen and isn't `ready` until it has.
 * Each voice exposes one `play` and connects its `output` into the engine.
 */

import * as Tone from "tone";
import type { BeatVoice } from "./beat";
import { SAMPLE_NOTES } from "./sampleMaps";

import type { BassSound, KeysTone, LeadVoice } from "./instruments";

export type { BassSound, KeysTone, LeadVoice } from "./instruments";

export interface Voice {
  play(notes: string[], duration: number, time: number, velocity: number): void;
  output: Tone.ToneAudioNode;
  /** False while a sampled voice is still downloading; the part sits out until then. */
  ready(): boolean;
  dispose(): void;
}

const always = () => true;

/** Monophonic Tone sources reject non-increasing start times; drop those hits. */
export function monoGuard<A extends unknown[]>(fire: (time: number, ...rest: A) => void) {
  let last = -Infinity;
  return (time: number, ...rest: A) => {
    if (time <= last + 0.001) return;
    last = time;
    try {
      fire(time, ...rest);
    } catch {
      /* a dropped note beats a crashed graph */
    }
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- PolySynth's voice generic doesn't unify across voice types
function polyVoice(synth: Tone.PolySynth<any>, output: Tone.ToneAudioNode, extra: Tone.ToneAudioNode[] = []): Voice {
  synth.maxPolyphony = 24;
  return {
    play: (notes, duration, time, velocity) => synth.triggerAttackRelease(notes, duration, time, velocity),
    output,
    ready: always,
    dispose: () => {
      synth.dispose();
      extra.forEach((n) => n.dispose());
    },
  };
}

export function createKeys(tone: KeysTone): Voice {
  if (tone === "piano") return sampledVoice("piano");
  if (tone === "rhodes") {
    // FM electric piano: 1:1 for the body, a fast modulation decay for the bark.
    const synth = new Tone.PolySynth(Tone.FMSynth, {
      harmonicity: 1,
      modulationIndex: 3.2,
      oscillator: { type: "sine" },
      modulation: { type: "sine" },
      envelope: { attack: 0.004, decay: 2.2, sustain: 0.18, release: 1.4 },
      modulationEnvelope: { attack: 0.002, decay: 0.35, sustain: 0.08, release: 0.6 },
      volume: -10,
    });
    return polyVoice(synth, synth);
  }
  if (tone === "felt") {
    const synth = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: "triangle" },
      envelope: { attack: 0.008, decay: 2.8, sustain: 0, release: 1.6 },
      volume: -6,
    });
    const lp = new Tone.Filter(1300, "lowpass");
    synth.connect(lp);
    return polyVoice(synth, lp, [lp]);
  }
  const synth = new Tone.PolySynth(Tone.Synth, {
    oscillator: { type: "fatsawtooth", count: 3, spread: 18 },
    envelope: { attack: 0.35, decay: 1.5, sustain: 0.55, release: 2.2 },
    volume: -20,
  });
  const lp = new Tone.Filter(900, "lowpass", -24);
  synth.connect(lp);
  return polyVoice(synth, lp, [lp]);
}

/** `lite`: a phone's vibes ring shorter and cap their voices, so a phrase doesn't pile up FM voices. */
export function createLead(voice: LeadVoice, lite = false): Voice {
  if (voice === "sax" || voice === "harp" || voice === "xylophone") return sampledVoice(voice);
  if (voice === "vibes") {
    // Vibraphone: a metallic mallet strike (strong 1:4 FM partial that dies in
    // ~0.1 s) over a pure ringing bar, motor tremolo, and the bar left to ring
    // like the sustain pedal is down.
    const synth = new Tone.PolySynth(Tone.FMSynth, {
      harmonicity: 4,
      modulationIndex: 7,
      oscillator: { type: "sine" },
      modulation: { type: "sine" },
      // Linear decay: Tone's exponential curve dies far faster than `decay`
      // suggests (measured: 1.5% left after 1 s with decay 2.4).
      envelope: { attack: 0.001, decay: 4, decayCurve: "linear", sustain: 0, release: lite ? 1.2 : 2 },
      modulationEnvelope: { attack: 0.001, decay: 0.25, sustain: 0.02, release: 0.3 },
      volume: -9,
    });
    synth.maxPolyphony = lite ? 16 : 24;
    const motor = new Tone.Tremolo({ frequency: 5.2, depth: 0.35 }).start();
    synth.connect(motor);
    return {
      play: (notes, duration, time, velocity) => synth.triggerAttackRelease(notes, Math.max(duration, lite ? 0.9 : 1.6), time, velocity),
      output: motor,
      ready: always,
      dispose: () => [synth, motor].forEach((n) => n.dispose()),
    };
  }
  // Flute: sine with delayed vibrato plus a breath-noise layer on the same envelope.
  const tone = new Tone.Synth({
    oscillator: { type: "sine" },
    envelope: { attack: 0.07, decay: 0.2, sustain: 0.8, release: 0.35 },
    volume: -6,
  });
  const vibrato = new Tone.Vibrato({ frequency: 5, depth: 0.06 });
  const breath = new Tone.Noise("pink");
  const breathBp = new Tone.Filter({ type: "bandpass", frequency: 1600, Q: 1.2 });
  const breathEnv = new Tone.AmplitudeEnvelope({ attack: 0.05, decay: 0.15, sustain: 0.25, release: 0.3 });
  const breathLevel = new Tone.Gain(0.12);
  const out = new Tone.Gain(1);
  tone.connect(vibrato);
  vibrato.connect(out);
  breath.connect(breathBp);
  breathBp.connect(breathEnv);
  breathEnv.connect(breathLevel);
  breathLevel.connect(out);
  breath.start();
  const fire = monoGuard((time: number, note: string, duration: number, velocity: number) => {
    tone.triggerAttackRelease(note, duration, time, velocity);
    breathEnv.triggerAttackRelease(duration, time, velocity);
  });
  return {
    play: (notes, duration, time, velocity) => fire(time, notes[0]!, duration, velocity),
    output: out,
    ready: always,
    dispose: () => [tone, vibrato, breath, breathBp, breathEnv, breathLevel, out].forEach((n) => n.dispose()),
  };
}

// ---------------------------------------------------------------------------
// Sampled voices and the bass
// ---------------------------------------------------------------------------

type SampledName = keyof typeof SAMPLE_NOTES;

/** Level and release per sampled voice, tuned by ear against the synths (Dec 12 audition). */
const SAMPLED_TUNING: Record<SampledName, { db: number; release: number }> = {
  piano: { db: -12, release: 1.2 },
  upright: { db: -5, release: 0.3 },
  electric: { db: -8, release: 0.3 },
  sax: { db: -12, release: 0.35 },
  harp: { db: -8, release: 1.4 },
  xylophone: { db: -14, release: 0.8 },
};

/** Opus where the browser decodes it, else the AAC fallback (like the Beds). */
function sampleExt(): "webm" | "m4a" {
  const opus = typeof Audio !== "undefined" && new Audio().canPlayType('audio/webm; codecs="opus"') !== "";
  return opus ? "webm" : "m4a";
}

function sampledVoice(name: SampledName): Voice {
  const ext = sampleExt();
  const urls = Object.fromEntries(SAMPLE_NOTES[name].map((n) => [n, `${n.replace("#", "s")}.${ext}`]));
  const tuning = SAMPLED_TUNING[name];
  let loaded = false;
  const sampler = new Tone.Sampler({
    urls,
    baseUrl: `/instruments/${name}/`,
    release: tuning.release,
    volume: tuning.db,
    onload: () => {
      loaded = true;
    },
    // A missing file leaves the part sitting out rather than breaking the band.
    onerror: () => {},
  });
  return {
    play: (notes, duration, time, velocity) => {
      if (!loaded) return;
      try {
        sampler.triggerAttackRelease(notes, duration, time, velocity);
      } catch {
        /* a dropped note beats a crashed graph */
      }
    },
    output: sampler,
    ready: () => loaded,
    dispose: () => sampler.dispose(),
  };
}

/** The bass: a plucked upright or electric (sampled), or the triangle synth. */
export function createBass(sound: BassSound): Voice {
  if (sound !== "synth") return sampledVoice(sound);
  const synth = new Tone.MonoSynth({
    oscillator: { type: "triangle" },
    filter: { type: "lowpass", Q: 1, rolloff: -24 },
    filterEnvelope: { attack: 0.004, decay: 0.25, sustain: 0.3, release: 0.4, baseFrequency: 90, octaves: 1.8 },
    envelope: { attack: 0.006, decay: 0.5, sustain: 0.4, release: 0.25 },
    volume: -2,
  });
  const fire = monoGuard((t: number, note: string, dur: number, vel: number) => synth.triggerAttackRelease(note, dur, t, vel));
  return {
    play: (notes, duration, time, velocity) => fire(time, notes[0]!, duration, velocity),
    output: synth,
    ready: always,
    dispose: () => synth.dispose(),
  };
}

// ---------------------------------------------------------------------------
// The drum kit
// ---------------------------------------------------------------------------


export type KitName = "beat" | "brushes";

export interface DrumKit {
  play(voice: BeatVoice, kit: KitName, time: number, velocity: number): void;
  dispose(): void;
}

/**
 * Two synthesized kits on one bus. The lo-fi kit: a punchy kick (a pitch-swept
 * sub with a click on top, warmed and low-passed), a snare with a tuned body
 * under its rattle, crisp filtered-noise hats, a rim and a ride. The brushes
 * kit plays the same grid as a jazz drummer would: a soft kick, brush slaps
 * for the snare, brush strokes for the hats, a swish for the open hat.
 * The whole kit gets a dusty top end and a little glue.
 */
export function createDrumKit(destination: Tone.InputNode): DrumKit {
  const nodes: Tone.ToneAudioNode[] = [];
  const keep = <T extends Tone.ToneAudioNode>(n: T): T => (nodes.push(n), n);

  const glue = keep(new Tone.Compressor({ threshold: -18, ratio: 2.5, attack: 0.01, release: 0.12 })).connect(destination);
  const dust = keep(new Tone.Filter({ type: "lowpass", frequency: 9000, rolloff: -12 })).connect(glue);

  // --- the lo-fi kit ---
  const kickWarm = keep(new Tone.Filter({ type: "lowpass", frequency: 4200, rolloff: -24 })).connect(dust);
  const kickDrive = keep(new Tone.Distortion({ distortion: 0.18, wet: 0.6 })).connect(kickWarm);
  const kick = keep(
    new Tone.MembraneSynth({ pitchDecay: 0.045, octaves: 4.5, oscillator: { type: "sine" }, envelope: { attack: 0.001, decay: 0.42, sustain: 0, release: 0.1 }, volume: 0 }),
  ).connect(kickDrive);
  const clickHp = keep(new Tone.Filter({ type: "highpass", frequency: 2500 })).connect(dust);
  const click = keep(new Tone.NoiseSynth({ noise: { type: "white" }, envelope: { attack: 0.0005, decay: 0.008, sustain: 0, release: 0.005 }, volume: -16 })).connect(clickHp);

  const snareBody = keep(
    new Tone.MembraneSynth({ pitchDecay: 0.02, octaves: 1.6, oscillator: { type: "triangle" }, envelope: { attack: 0.001, decay: 0.13, sustain: 0, release: 0.05 }, volume: -7 }),
  ).connect(dust);
  const snareHp = keep(new Tone.Filter({ type: "highpass", frequency: 1300 })).connect(dust);
  const snareRattle = keep(new Tone.NoiseSynth({ noise: { type: "white" }, envelope: { attack: 0.001, decay: 0.19, sustain: 0, release: 0.06 }, volume: -5 })).connect(snareHp);

  const rim = keep(
    new Tone.MembraneSynth({ pitchDecay: 0.006, octaves: 1.5, envelope: { attack: 0.001, decay: 0.05, sustain: 0, release: 0.02 }, volume: -10 }),
  ).connect(dust);

  const hatHp = keep(new Tone.Filter({ type: "highpass", frequency: 7200 })).connect(dust);
  const hat = keep(new Tone.NoiseSynth({ noise: { type: "white" }, envelope: { attack: 0.001, decay: 0.045, sustain: 0, release: 0.02 }, volume: -12 })).connect(hatHp);
  const openHat = keep(new Tone.NoiseSynth({ noise: { type: "white" }, envelope: { attack: 0.002, decay: 0.34, sustain: 0, release: 0.1 }, volume: -17 })).connect(hatHp);

  const rideHp = keep(new Tone.Filter({ type: "highpass", frequency: 5200 })).connect(dust);
  const ride = keep(new Tone.NoiseSynth({ noise: { type: "white" }, envelope: { attack: 0.001, decay: 0.22, sustain: 0, release: 0.1 }, volume: -19 })).connect(rideHp);

  // --- the brushes kit ---
  const softKickLp = keep(new Tone.Filter(220, "lowpass")).connect(dust);
  const softKick = keep(
    new Tone.MembraneSynth({ pitchDecay: 0.03, octaves: 4.5, envelope: { attack: 0.002, decay: 0.32, sustain: 0, release: 0.1 }, volume: -2 }),
  ).connect(softKickLp);
  const slapBp = keep(new Tone.Filter({ type: "bandpass", frequency: 2200, Q: 0.7 })).connect(dust);
  const slap = keep(new Tone.NoiseSynth({ noise: { type: "pink" }, envelope: { attack: 0.003, decay: 0.18, sustain: 0, release: 0.05 }, volume: -3 })).connect(slapBp);
  const strokeBp = keep(new Tone.Filter({ type: "bandpass", frequency: 3200, Q: 0.6 })).connect(dust);
  const stroke = keep(new Tone.NoiseSynth({ noise: { type: "pink" }, envelope: { attack: 0.012, decay: 0.12, sustain: 0, release: 0.05 }, volume: -11 })).connect(strokeBp);
  const swishBp = keep(new Tone.Filter({ type: "bandpass", frequency: 3800, Q: 0.5 })).connect(dust);
  const swish = keep(new Tone.NoiseSynth({ noise: { type: "pink" }, envelope: { attack: 0.09, decay: 0.28, sustain: 0, release: 0.08 }, volume: -14 })).connect(swishBp);

  const fire = {
    kick: monoGuard((t: number, v: number) => {
      kick.triggerAttackRelease("A1", 0.3, t, v);
      click.triggerAttackRelease(0.01, t, v);
    }),
    snare: monoGuard((t: number, v: number) => {
      snareBody.triggerAttackRelease("D3", 0.1, t, v);
      snareRattle.triggerAttackRelease(0.15, t, v);
    }),
    rim: monoGuard((t: number, v: number) => rim.triggerAttackRelease("E5", 0.04, t, v)),
    hat: monoGuard((t: number, v: number) => hat.triggerAttackRelease(0.03, t, v)),
    openhat: monoGuard((t: number, v: number) => openHat.triggerAttackRelease(0.25, t, v)),
    ride: monoGuard((t: number, v: number) => ride.triggerAttackRelease(0.15, t, v)),
    softKick: monoGuard((t: number, v: number) => softKick.triggerAttackRelease("A0", 0.2, t, v)),
    slap: monoGuard((t: number, v: number) => slap.triggerAttackRelease(0.15, t, v)),
    stroke: monoGuard((t: number, v: number) => stroke.triggerAttackRelease(0.1, t, v)),
    swish: monoGuard((t: number, v: number) => swish.triggerAttackRelease(0.3, t, v)),
  };

  return {
    play(voice, kit, time, velocity) {
      if (kit === "beat") return fire[voice](time, velocity);
      switch (voice) {
        case "kick":
          return fire.softKick(time, velocity);
        case "snare":
          return fire.slap(time, velocity * 0.8);
        case "hat":
          return fire.stroke(time, velocity * 0.8);
        case "openhat":
          return fire.swish(time, velocity);
        case "rim":
          return fire.rim(time, velocity * 0.7);
        case "ride":
          return fire.ride(time, velocity * 0.7);
      }
    },
    dispose: () => nodes.forEach((n) => n.dispose()),
  };
}
