/**
 * The Track engine: one Tone.js graph that plays procedural lo-fi jazz over
 * the Changes of a Standard.
 *
 * Every bar, a loop on the transport picks the bar's chords (reharmonized
 * per Chorus), asks each Instrument for its events, and schedules them with
 * swing and humanized timing. At the top of each Chorus the Lead plans its
 * phrases from the Motif. Beds (recorded rain, crackle, fireplace) run off
 * the beat clock, after the mix bus.
 *
 *   keys ─ tremolo ─ wow ─┐
 *   bass ─────────────────┤
 *   drums ────────────────┼─▶ wow ─ flutter ─▶ warmth lowpass ─▶ tape ─▶ comp ─┬─▶ limiter ─▶ out
 *   lead ─ low cut ───────┘        (reverb send)                               │
 *   crackle Bed ─ its own warmth lowpass ─────────────────────────────────────┤
 *   other Beds ────────────────────────────────────────────────────────────────┘
 *
 * The wow's rate drifts, so the wobble never repeats the same way twice.
 */

import * as Tone from "tone";
import { KEY_NAMES, chordName, chorusChart, type Bar, type ChartBar } from "./chords";
import { BED_NAMES, createBed, type Bed, type BedName, type BedStatus } from "./beds";
import { leadSitsOut, planLeadChorus, randomMotif, sanitizeMotif, type Motif } from "./motif";
import { reharmonize, applyPins, pinKey, repeatReharm } from "./reharm";
import { EXPRESSION_DEFAULTS, WOW, buildDepth, busLevelDb, calmness, drumFill, intensityAt, keysFillScale, leadLayOut, reharmReroll, turnaroundScale, laidBackMs, roomReturnDb, wobbleDepths } from "./expression";
import { createRotation, songChoruses, type Rotation } from "./rotation";
import { createRng } from "./rng";
import { createSong, type MomentKind, type Song } from "./song";
import { getStandard, standardsFor, type Mood, type Standard } from "./standards";
import {
  bassEvents,
  endingEvents,
  keysEvents,
  SEGUE_CHORD,
  segueEvents,
  slotToSeconds,
  slotsToSeconds,
  type NoteEvent,
} from "./theory";
import { BEAT_VOICES, defaultBeatFor, beatBar, kitFor, stepToSeconds, type BeatGrid, type BeatVoice, type KitChoice } from "./beat";
import { createBass, createDrumKit, createKeys, createLead, type BassSound, type KeysTone, type KitName, type LeadVoice, type Voice } from "./voices";

export type { BassSound, KeysTone, LeadVoice } from "./voices";
export type { MomentKind } from "./song";
export type PartName = "keys" | "bass" | "drums" | "lead";

export interface Vibe {
  /** The room's Standard id (the radio's anchor). Unknown ids fall back to the mood's first Standard. */
  standard: string;
  mood: Mood;
  /** Tonic pitch class to play in, or null for the Standard's usual key. */
  key: number | null;
  bpm: number;
  /** Offbeat position within the beat: 0.54 near-straight … 0.67 triplet. Bossa plays its own 0.52. */
  swing: number;
  /** 0 = dark and muffled, 1 = open. */
  warmth: number;
  /** 0–1 how busy the players are and how much the Changes get reharmonized. */
  density: number;
  keysTone: KeysTone;
  leadVoice: LeadVoice;
  bassSound: BassSound;
  /** The Lead's seed phrase; null rolls a random one per Standard. */
  motif: Motif | null;
  /** Which Instruments play. Two → duet, three → trio, four → quartet. */
  parts: Record<PartName, boolean>;
  /** Per-Instrument level, 0–1 (0.75 = the default balance). */
  mix: Record<PartName, number>;
  beds: Record<BedName, number>;
  /** "Stay on this song": the radio doesn't move on by itself. */
  stay: boolean;
  /** 0 on the beat … 1 the players a little behind the drums. */
  laidBack: number;
  /** 0 hushed … 1 cooking; the band builds and settles around it through each song. */
  intensity: number;
  /** Hold the intensity flat. */
  steady: boolean;
  /** The Lead: 0 sparse … 1 chatty. */
  leadTalk: number;
  /** The Lead: 0 close to the tune … 1 wandering. */
  leadRoam: number;
  /** 0 dry … 1 roomy. */
  room: number;
  /** Tape wobble 0–1. */
  wobble: number;
  /** 0 lively … 1 deep focus: how often something new happens in the band, and how much each Song builds. */
  focus: number;
  /** The drum grid; null plays the built-in grid for the song's feel. */
  beat: BeatGrid | null;
  /** Which kit plays it; auto picks brushes for ballads and a hushed band. */
  kit: KitChoice;
  /** The listener's pinned Substitutions, by `pinKey(standard, bar)`; they play from the next Chorus. */
  pins: Record<string, Bar>;
}

const DEFAULT_VIBE: Vibe = {
  standard: "autumn-leaves",
  mood: "minor",
  key: null,
  bpm: 74,
  swing: 0.6,
  warmth: 0.45,
  density: 0.4,
  keysTone: "pad",
  leadVoice: "vibes",
  bassSound: "upright",
  motif: null,
  parts: { keys: true, bass: true, drums: true, lead: true },
  mix: { keys: 0.75, bass: 0.75, drums: 0.75, lead: 0.75 },
  beds: { rain: 0.35, crackle: 0.3, fireplace: 0, wind: 0 },
  stay: false,
  laidBack: EXPRESSION_DEFAULTS.laidBack,
  intensity: EXPRESSION_DEFAULTS.intensity,
  steady: EXPRESSION_DEFAULTS.steady,
  leadTalk: EXPRESSION_DEFAULTS.leadTalk,
  leadRoam: EXPRESSION_DEFAULTS.leadRoam,
  room: EXPRESSION_DEFAULTS.room,
  wobble: EXPRESSION_DEFAULTS.wobble,
  focus: EXPRESSION_DEFAULTS.focus,
  beat: null,
  kit: "auto",
  pins: {},
};

export interface EngineState {
  playing: boolean;
  standard: { id: string; title: string };
  keyName: string;
  bpm: number;
  chorus: number;
  /** Bar within the Chorus, 1-based for display. */
  bar: number;
  bars: number;
  chord: string;
  lineup: "solo" | "duet" | "trio" | "quartet";
  liveParts: PartName[];
  leadVoice: LeadVoice | null;
  motif: Motif | null;
  beds: Record<BedName, BedStatus>;
  /** "tune" while the song plays, "ending" while it ends gently, "segue" on the bridge bar into the next. */
  phase: "tune" | "ending" | "segue";
  /** A moment the band is in: someone soloing, or only the keys playing. */
  moment: "solo" | "keys-only" | null;
  /** The song coming next, once the band is ending or segueing out of this one. */
  upNext: { id: string; title: string } | null;
  stay: boolean;
  /** Paused by the listener: silent, holding its place in the song. */
  paused: boolean;
  /** Master volume, 0–1, over the band and the Beds. */
  volume: number;
  /** The Changes as the band plays them this Chorus, bar by bar. */
  chart: ChartBar[];
  /** The tonic pitch class the band plays in, for naming chords. */
  keyPc: number;
}

export interface TrackEngine {
  start(): Promise<void>;
  stop(): void;
  setVibe(patch: Partial<Vibe>): void;
  getVibe(): Vibe;
  getState(): EngineState;
  subscribe(listener: (s: EngineState) => void): () => void;
  /** Play this Standard next: the band finishes its phrase, ends gently, then starts it. */
  cue(standard: string): void;
  /** End this song gently at the next phrase and move on. */
  next(): void;
  /** A one-off moment from the next phrase: a solo, keys only, or end the song now. */
  moment(kind: MomentKind): void;
  /** Fade everything out (band and Beds) and hold the song where it is. */
  pause(): void;
  /** Fade back in where the song left off. */
  resume(): void;
  /** Master volume, 0–1, over the band and the Beds. */
  setVolume(v: number): void;
  /** One readable line for the Radio's clipboard copy. */
  describe(): string;
  dispose(): void;
}

const LINEUPS = ["solo", "solo", "duet", "trio", "quartet"] as const;
const jitter = (rng: () => number, ms: number) => ((rng() * 2 - 1) * ms) / 1000;
const midiToNote = (m: number) => Tone.Frequency(m, "midi").toNote();

function mergeVibe(base: Vibe, patch: Partial<Vibe>): Vibe {
  return {
    ...base,
    ...patch,
    parts: { ...base.parts, ...patch.parts },
    mix: { ...base.mix, ...patch.mix },
    beds: { ...base.beds, ...patch.beds },
  };
}

/**
 * `lite`: a phone's lighter mix, so its audio thread keeps up instead of
 * crackling and stalling: a shorter reverb tail, no tape wow and flutter on the
 * whole mix (the keys keep their own), a vibes lead that rings shorter, and
 * the crackle and fireplace Beds at half (harsh on a phone's speaker), and
 * a bass you can hear on one (see phoneBass).
 */
/**
 * The bass as a phone can play it, into `out`: a high-pass under 60 Hz (a small
 * speaker only hums there), a light waveshaper adding the octave overtone (the
 * ear fills in the fundamental from it), and a broad lift around 200 Hz.
 */
function phoneBass(out: Tone.InputNode): Tone.InputNode {
  const lift = new Tone.Filter({ type: "peaking", frequency: 200, Q: 0.8, gain: 6 });
  const gain = new Tone.Gain(1.3);
  const overtone = new Tone.Chebyshev(2);
  overtone.wet.value = 0.45;
  const highpass = new Tone.Filter({ type: "highpass", frequency: 60, Q: 0.5 });
  highpass.chain(overtone, lift, gain);
  gain.connect(out);
  return highpass;
}

export function createTrackEngine(initial: Partial<Vibe> = {}, { lite = false }: { lite?: boolean } = {}): TrackEngine {
  let vibe: Vibe = mergeVibe(DEFAULT_VIBE, initial);
  const transport = Tone.getTransport();
  transport.bpm.value = vibe.bpm;
  transport.timeSignature = 4;

  /**
   * Glide the tempo to `bpm` over `seconds`, from `at` (default now). Tone ramps
   * the transport's tempo exponentially, and an exponential ramp between two
   * equal values is 0/0: every tick time after it becomes NaN and the
   * transport's timeline search never ends, freezing the page. So a glide to
   * the tempo it's already at is skipped, and the tempo is just held there.
   */
  const glideTempo = (bpm: number, seconds: number, at?: number) => {
    if (!Number.isFinite(bpm) || bpm <= 0) return;
    const from = at === undefined ? transport.bpm.value : transport.bpm.getValueAtTime(at);
    if (Math.abs(from - bpm) < 0.01) return;
    transport.bpm.rampTo(bpm, seconds, at);
  };

  // --- master chain -------------------------------------------------------
  // limiter → pause fade → master volume → speakers: both cover the band and the Beds.
  let volume = 0.8;
  let paused = false;
  let pauseTimer: ReturnType<typeof setTimeout> | null = null;
  const master = new Tone.Gain(volumeGain(volume)).toDestination();
  const pauseFade = new Tone.Gain(1).connect(master);
  const limiter = new Tone.Limiter(-1).connect(pauseFade);
  const comp = new Tone.Compressor({ threshold: -22, ratio: 3, attack: 0.02, release: 0.25 }).connect(limiter);
  const tape = new Tone.Chebyshev(2);
  tape.wet.value = 0.12;
  tape.connect(comp);
  const warmth = new Tone.Filter({ type: "lowpass", frequency: warmthHz(vibe.warmth), rolloff: -24, Q: 0.4 }).connect(tape);
  // Tape on the whole mix, from the wobble setting: a faint fast flutter, and
  // a slow wow whose rate wanders.
  const flutter = new Tone.Vibrato({ frequency: WOW.flutter, depth: wobbleDepths(vibe.wobble).flutter }).connect(warmth);
  flutter.wet.value = wobbleDepths(vibe.wobble).flutter > 0 ? 1 : 0;
  const mixWobble = new Tone.Vibrato({ depth: wobbleDepths(vibe.wobble).mix }).connect(flutter);
  // No wow asked for: the mix passes straight through.
  mixWobble.wet.value = wobbleDepths(vibe.wobble).mix > 0 ? 1 : 0;
  const mixWowRate = new Tone.LFO({ frequency: WOW.mix.drift, min: WOW.mix.min, max: WOW.mix.max }).connect(mixWobble.frequency).start();
  // The crackle Bed is part of the tape: it dulls with the warmth, but skips the
  // wobble and the compressor, so the band can't make it pump.
  const crackleWarmth = new Tone.Filter({ type: "lowpass", frequency: warmthHz(vibe.warmth), rolloff: -24, Q: 0.4 }).connect(limiter);
  const BUS_GAIN = 0.9;
  // A phone skips the whole-mix wow and flutter: two modulated delay lines on every sample of the mix.
  const bus = new Tone.Gain(BUS_GAIN).connect(lite ? warmth : mixWobble);

  const reverb = new Tone.Reverb({ decay: lite ? 1.6 : 3.2, preDelay: 0.02, wet: 1 });
  const reverbReturn = new Tone.Channel({ volume: roomReturnDb(vibe.room) }).connect(bus);
  reverb.connect(reverbReturn);
  const reverbSend = new Tone.Channel().connect(reverb);
  reverbSend.receive("cozy-verb");

  const mkChannel = (volume: number, send: number) => {
    const ch = new Tone.Channel({ volume }).connect(bus);
    ch.send("cozy-verb", send);
    return ch;
  };
  /** Channel level at mix 0.75; the mix control moves around this. */
  const BASE_DB: Record<PartName, number> = { keys: -5, bass: -8, drums: -4, lead: -4 };
  const channels: Record<PartName, Tone.Channel> = {
    keys: mkChannel(BASE_DB.keys, -10),
    bass: mkChannel(BASE_DB.bass, -30),
    drums: mkChannel(BASE_DB.drums, -18),
    lead: mkChannel(BASE_DB.lead, -12),
  };
  const mixDb = (p: PartName) => {
    const l = Math.min(1, Math.max(0, vibe.mix[p]));
    return l === 0 ? -Infinity : BASE_DB[p] + Tone.gainToDb(l / 0.75);
  };
  const applyMix = () =>
    (Object.keys(channels) as PartName[]).forEach((p) => channels[p].volume.rampTo(mixDb(p), 0.15));
  applyMix();

  const keysWobble = new Tone.Vibrato({ depth: wobbleDepths(vibe.wobble).keys }).connect(channels.keys);
  const keysWowRate = new Tone.LFO({ frequency: WOW.keys.drift, min: WOW.keys.min, max: WOW.keys.max }).connect(keysWobble.frequency).start();
  const keysTremolo = new Tone.Tremolo({ frequency: 3.5, depth: 0.25, spread: 60 }).connect(keysWobble).start();
  // Keep the Lead clear of the bass's low end so it doesn't get washed out.
  const leadClear = new Tone.Filter({ type: "highpass", frequency: 240, rolloff: -12 }).connect(channels.lead);

  /** A Bed's level as played: a phone's small, bright speaker makes crackle and fire harsh, so they play at half. */
  const bedLevel = (n: BedName) => vibe.beds[n] * (lite && (n === "crackle" || n === "fireplace") ? 0.5 : 1);

  // --- instruments --------------------------------------------------------
  let keys: Voice = createKeys(vibe.keysTone);
  keys.output.connect(keysTremolo);
  let lead: Voice = createLead(vibe.leadVoice, lite);
  lead.output.connect(leadClear);

  // A phone's speaker can't play a bass note's fundamental (it hums), so there the bass
  // loses its sub, gains its octave overtone (the ear hears the note from it), and lifts
  // where a small speaker still answers. Desktop goes straight to its channel.
  const bassIn: Tone.InputNode = lite ? phoneBass(channels.bass) : channels.bass;
  let bass: Voice = createBass(vibe.bassSound);
  bass.output.connect(bassIn);

  const drums = createDrumKit(channels.drums);
  /** The kit playing now (shown on the Radio, used by the ending). */
  let kitNow: KitName = "beat";

  // --- Beds -----------------------------------------------------------------
  const beds = Object.fromEntries(BED_NAMES.map((n) => [n, createBed(n, n === "crackle" ? crackleWarmth : limiter)])) as Record<BedName, Bed>;
  const bedStatuses = () =>
    Object.fromEntries(BED_NAMES.map((n) => [n, beds[n].status()])) as Record<BedName, BedStatus>;

  // --- song position --------------------------------------------------------
  const rng = createRng((Date.now() & 0xffff) ^ 0x5eed);
  let chorusBars: Bar[] = [];
  /** The Song's own reharm, rolled on its second Chorus; later Choruses mostly repeat it. */
  let songReharm: { bars: Bar[]; density: number } | null = null;
  /** The Lead lays out this whole Chorus (a solo ignores it). */
  let leadSatOut = false;
  /** What the Radio's chord strip shows: this Chorus's bars, named in the key. */
  let chart: ChartBar[] = [];
  let leadPlan: { perBar: NoteEvent[][]; leadBusy: boolean[] } | null = null;
  let lastVoicing: number[] | null = null;
  let playingStandard: Standard = resolveStandard();
  let rolledMotif: Motif = randomMotif(rng);
  /** The room's own song anchors the radio's style. */
  let rotation: Rotation = createRotation(playingStandard, vibe.bpm, rng);
  /** The tempo the rotation's pool was picked for. */
  let rotationBpm = vibe.bpm;
  const reanchor = () => {
    rotation = createRotation(resolveStandard(), vibe.bpm, rng);
    rotationBpm = vibe.bpm;
  };
  const newSong = (s: Standard): Song => createSong(s.bars.length, songChoruses(s, vibe.bpm, rng));
  let song: Song = newSong(playingStandard);
  /** A song asked for (by the room or by hand), played after this one ends. */
  let queued: string | null = null;
  /** Picked when the ending starts, so the Radio can say what's next. */
  let upNext: Standard | null = null;

  function resolveStandard(): Standard {
    const s = getStandard(vibe.standard);
    return s ?? standardsFor(vibe.mood)[0]!;
  }
  const playKey = () => vibe.key ?? playingStandard.key;
  const mood = () => playingStandard.mood;
  const motif = () => sanitizeMotif(vibe.motif) ?? rolledMotif;
  const feel = () => playingStandard.feel;
  const swingNow = () => (feel() === "bossa" ? 0.52 : vibe.swing);

  const pickNext = (): Standard => {
    const id = queued ?? rotation.next(playingStandard.id);
    queued = null;
    return getStandard(id) ?? playingStandard;
  };
  /** The drums carried on from the last Song (a Segue): every row plays from the top. */
  let drumsBuilt = false;
  /**
   * Start `s` from the top. After an ending the band comes back in one player
   * per bar; after a Segue (`carryOn`) everyone simply keeps playing.
   */
  const startSong = (s: Standard, time: number, carryOn = false) => {
    playingStandard = s;
    chart = chorusChart(s.bars, s.bars, playKey());
    rolledMotif = randomMotif(rng);
    song = newSong(s);
    songReharm = null;
    leadSatOut = false;
    upNext = null;
    drumsBuilt = carryOn;
    if (!carryOn) {
      lastVoicing = null;
      playing.clear();
    }
    transport.bpm.cancelScheduledValues(time);
    glideTempo(vibe.bpm, 0.2, time);
  };

  /**
   * Parts actually playing. Wanted parts that are off leave at once; parts
   * that are switched on join **one per bar**, in band order, like a count-in.
   * So a whole lineup arriving at once (a fast stream) still enters musically.
   */
  const ENTRY_ORDER: PartName[] = ["keys", "bass", "drums", "lead"];
  const playing = new Set<PartName>();
  /** Keys only: the others drop out, the keys come in if they weren't playing. */
  const advanceLineup = (keysOnly = false) => {
    if (keysOnly && vibe.parts.keys) {
      playing.clear();
      playing.add("keys");
      return;
    }
    for (const p of [...playing]) if (!vibe.parts[p]) playing.delete(p);
    const next = ENTRY_ORDER.find((p) => vibe.parts[p] && !playing.has(p));
    if (next) playing.add(next);
  };
  const liveParts = () => ENTRY_ORDER.filter((p) => playing.has(p));

  function snapshot(playing: boolean): Omit<EngineState, "chord" | "chorus" | "bar" | "phase" | "moment"> {
    const parts = liveParts();
    return {
      playing,
      standard: { id: playingStandard.id, title: playingStandard.title },
      keyName: `${KEY_NAMES[playKey()]} ${mood()}`,
      bpm: vibe.bpm,
      bars: playingStandard.bars.length,
      lineup: LINEUPS[parts.length]!,
      liveParts: parts,
      leadVoice: vibe.parts.lead ? vibe.leadVoice : null,
      motif: vibe.parts.lead ? motif() : null,
      beds: bedStatuses(),
      upNext: upNext ? { id: upNext.id, title: upNext.title } : null,
      stay: vibe.stay,
      paused,
      volume,
      chart,
      keyPc: playKey(),
    };
  }
  let state: EngineState = { ...snapshot(false), chord: "", chorus: 0, bar: 0, phase: "tune", moment: null };
  const listeners = new Set<(s: EngineState) => void>();
  const emit = (patch: Partial<EngineState>) => {
    state = { ...state, ...patch };
    listeners.forEach((l) => l(state));
  };
  // Beds report loading progress; wire them only once `emit` exists.
  BED_NAMES.forEach((n) => {
    beds[n].onStatus(() => emit({ beds: bedStatuses() }));
    beds[n].setLevel(bedLevel(n));
  });

  /** Whether the lead's current plan is a solo. */
  let soloing = false;
  /** A solo stretches out: chatty, wandering, busier. */
  const SOLO_STYLE = { talk: 0.95, roam: 0.85 };
  const planLead = (solo: boolean) => {
    if (!solo && leadSatOut) {
      leadPlan = { perBar: chorusBars.map(() => []), leadBusy: chorusBars.map(() => false) };
      return;
    }
    const focus = vibe.focus;
    const style = solo ? SOLO_STYLE : { talk: vibe.leadTalk, roam: vibe.leadRoam, turnaround: turnaroundScale(focus) };
    leadPlan = planLeadChorus(motif(), chorusBars, playKey(), mood(), solo ? Math.max(vibe.density, 0.8) : vibe.density, rng, style);
  };
  const startChorus = (chorus: number, solo: boolean) => {
    const amount = chorus === 0 ? vibe.density * 0.3 : 0.2 + vibe.density * 0.6;
    // The band's own reharmonizing, then the listener's pins on top. The first
    // Chorus is lightly coloured; the second rolls the Song's reharm (again if
    // Busy-ness moved), and later ones repeat it with a few bars rolled afresh.
    const fresh = reharmonize(playingStandard.bars, amount, rng);
    let own = fresh;
    if (chorus > 0 && songReharm && songReharm.density === vibe.density) {
      own = repeatReharm(songReharm.bars, fresh, reharmReroll(vibe.focus), rng);
    } else if (chorus > 0) {
      songReharm = { bars: fresh, density: vibe.density };
    }
    chorusBars = applyPins(own, playingStandard.id, vibe.pins);
    const pinned = new Set(playingStandard.bars.map((_, i) => i).filter((i) => vibe.pins[pinKey(playingStandard.id, i)]));
    chart = chorusChart(chorusBars, playingStandard.bars, playKey(), pinned);
    leadSatOut = !solo && leadSitsOut(chorus, leadSatOut, leadLayOut(vibe.focus), rng());
    planLead(solo);
  };

  type Play = (notes: string[], dur: number, time: number, vel: number) => void;
  const playBassNotes: Play = (n, d, t, v) => bass.play([n[0]!], d, t, v);
  /** `part` sets how far behind the drums it sits when the band plays laid back. */
  const voiceReady = (part: PartName) => (part === "keys" ? keys : part === "bass" ? bass : part === "lead" ? lead : null)?.ready() ?? true;
  const scheduleNotes = (events: NoteEvent[], barTime: number, bpm: number, play: Play, jitterMs: number, part: PartName) => {
    // A sampled voice still downloading sits out; it comes in on the first bar after it's ready.
    if (!voiceReady(part)) return;
    const behind = laidBackMs(part, vibe.laidBack) / 1000;
    for (const e of events) {
      const base = barTime + behind + slotToSeconds(e.slot, bpm, swingNow()) + jitter(rng, jitterMs);
      const dur = slotsToSeconds(e.length, bpm);
      if (e.strumMs && e.notes.length > 1) {
        const step = e.strumMs / 1000 / (e.notes.length - 1);
        e.notes.forEach((n, i) => play([midiToNote(n)], dur - i * step, base + i * step, e.velocity * (1 - i * 0.04)));
      } else {
        play(e.notes.map(midiToNote), dur, base, e.velocity);
      }
    }
  };

  function cue(id: string) {
    const s = getStandard(id);
    if (!s) return;
    // Already ending: that song comes next instead.
    if (upNext) {
      upNext = s;
      return;
    }
    // The song already playing: stay on it (undo an earlier cue's wrap-up).
    if (s.id === playingStandard.id) {
      if (queued) song.unwrap();
      queued = null;
      return;
    }
    queued = s.id;
    song.wrapUp();
  }

  /** The ending's two bars: everyone lands on the tonic together, easing the tempo, then it rings. */
  const playEnding = (step: number, time: number, bpm: number) => {
    if (step > 0) return;
    if (!upNext) upNext = pickNext();
    const barSeconds = (4 * 60) / bpm;
    glideTempo(vibe.bpm * 0.86, barSeconds * 1.5, time);
    const end = endingEvents(mood() === "minor", playKey(), lastVoicing);
    if (playing.has("keys")) scheduleNotes(end.keys, time, bpm, keys.play, 0, "keys");
    if (playing.has("bass")) scheduleNotes(end.bass, time, bpm, playBassNotes, 0, "bass");
    if (playing.has("lead")) scheduleNotes(end.lead, time, bpm, lead.play, 0, "lead");
    if (playing.has("drums")) {
      for (const d of end.drums) {
        const voice: BeatVoice = d.voice === "swish" ? "openhat" : BEAT_VOICES.includes(d.voice as BeatVoice) ? (d.voice as BeatVoice) : "ride";
        drums.play(voice, kitNow, time + jitter(rng, 4), d.velocity);
      }
    }
  };

  /** The Segue's bridge bar: the next Song's dominant on keys and bass, a light ride, no slowing down. */
  const playSegue = (time: number, bpm: number): string => {
    if (!upNext) upNext = pickNext();
    const nextKey = vibe.key ?? upNext.key;
    const bridge = segueEvents(nextKey, lastVoicing);
    if (playing.has("keys")) {
      scheduleNotes(bridge.keys, time, bpm, keys.play, 0, "keys");
      lastVoicing = bridge.voicing;
    }
    if (playing.has("bass")) scheduleNotes(bridge.bass, time, bpm, playBassNotes, 0, "bass");
    if (playing.has("drums")) {
      for (const d of bridge.drums) {
        const voice: BeatVoice = d.voice === "swish" ? "openhat" : "ride";
        drums.play(voice, kitNow, time + slotToSeconds(d.slot, bpm, swingNow()) + jitter(rng, 4), d.velocity);
      }
    }
    return chordName(SEGUE_CHORD, nextKey);
  };

  const loopId = transport.scheduleRepeat((time) => {
    // Nobody playing: a new song starts at once, no ending needed.
    if (queued && playing.size === 0) startSong(pickNext(), time);
    let plan = song.step(vibe.stay);
    if (plan.kind === "done") {
      startSong(upNext ?? pickNext(), time, plan.segue);
      plan = song.step(vibe.stay);
    }
    advanceLineup(plan.kind === "tune" && plan.keysOnly);
    const bpm = transport.bpm.value;

    if (plan.kind === "segue") {
      const chord = playSegue(time, bpm);
      Tone.getDraw().schedule(() => emit({ ...snapshot(true), phase: "segue", moment: null, chord }), time);
      return;
    }
    if (plan.kind === "ending") {
      playEnding(plan.step, time, bpm);
      Tone.getDraw().schedule(() => emit({ ...snapshot(true), phase: "ending", moment: null, chord: "" }), time);
      return;
    }
    if (plan.kind !== "tune") return;
    const barInChorus = plan.bar;
    if (barInChorus === 0) startChorus(plan.chorus, plan.solo);
    // A solo starting or ending mid-Chorus re-plans the rest of it.
    else if (plan.soloStarts || plan.solo !== soloing) planLead(plan.solo);
    soloing = plan.solo;

    const bars = chorusBars;
    const bar = bars[barInChorus]!;
    const nextBar = bars[(barInChorus + 1) % bars.length]!;
    const key = playKey();
    const leadOn = playing.has("lead");
    // With no lead playing, the keys take the solo.
    const keysSolo = plan.solo && !leadOn && playing.has("keys");
    const leadBusy = (leadOn || keysSolo) && (leadPlan?.leadBusy[barInChorus] ?? false);
    // The intensity this bar: around the setting, building and settling
    // through the song, lifted under a solo.
    const energy = Math.min(1, intensityAt(vibe.intensity, plan.progress, vibe.steady, buildDepth(vibe.focus)) + (plan.solo ? 0.15 : 0));
    bus.gain.rampTo(BUS_GAIN * Tone.dbToGain(busLevelDb(energy)), 0.6, time);

    if (playing.has("keys")) {
      // Soloing keys comp themselves with shells under the line.
      const { events, lastVoicing: lv } = keysEvents(bar, key, lastVoicing, vibe.density, leadBusy, feel(), rng, keysSolo ? 0.1 : energy, keysFillScale(vibe.focus));
      lastVoicing = lv;
      scheduleNotes(events, time, bpm, keys.play, 10, "keys");
      if (keysSolo && leadPlan) scheduleNotes(leadPlan.perBar[barInChorus] ?? [], time, bpm, keys.play, 12, "keys");
    }
    if (playing.has("bass")) {
      scheduleNotes(bassEvents(bar, nextBar, key, vibe.density, feel(), rng, energy), time, bpm, playBassNotes, 6, "bass");
    }
    if (playing.has("drums")) {
      // The grid, bar by bar from the song's top: it builds up, fills phrase ends, and thins before the ending.
      const grid = vibe.beat ?? defaultBeatFor(feel());
      const songBar = plan.chorus * bars.length + barInChorus;
      const fill = drumFill(songBar, barInChorus === bars.length - 1, vibe.focus, rng());
      const settle = !vibe.stay && plan.progress > 0.9;
      // The kit follows the intensity setting, not the arc, so it never switches mid-song.
      kitNow = kitFor(vibe.kit, feel(), vibe.intensity);
      for (const h of beatBar(grid, songBar, { energy, fill, settle, rng, calm: calmness(vibe.focus), built: drumsBuilt })) {
        drums.play(h.voice, kitNow, time + stepToSeconds(h.step, bpm, swingNow()) + jitter(rng, 5), h.velocity);
      }
    }
    if (leadOn && leadPlan) {
      scheduleNotes(leadPlan.perBar[barInChorus] ?? [], time, bpm, lead.play, 14, "lead");
    }

    const chord = bar.map((c) => chordName(c, key)).join(" · ");
    const moment = plan.solo ? ("solo" as const) : plan.keysOnly ? ("keys-only" as const) : null;
    const shown = { bar: barInChorus + 1, chorus: plan.chorus + 1, phase: "tune" as const, moment };
    Tone.getDraw().schedule(() => emit({ ...snapshot(true), ...shown, chord }), time);
  }, "1m", 0);

  return {
    async start() {
      await Tone.start();
      await reverb.ready;
      BED_NAMES.forEach((n) => beds[n].start());
      if (transport.state !== "started") {
        song = newSong(playingStandard);
        lastVoicing = null;
        transport.start("+0.1");
      }
      emit(snapshot(true));
    },
    stop() {
      if (pauseTimer) clearTimeout(pauseTimer);
      pauseTimer = null;
      paused = false;
      pauseFade.gain.cancelScheduledValues(0);
      pauseFade.gain.value = 1;
      transport.stop();
      transport.position = 0;
      // Drop a pending switch and the ending's slow-down.
      queued = null;
      upNext = null;
      transport.bpm.cancelScheduledValues(0);
      transport.bpm.value = vibe.bpm;
      playing.clear();
      BED_NAMES.forEach((n) => beds[n].stop());
      emit({ ...snapshot(false), chord: "", bar: 0, chorus: 0, phase: "tune", moment: null });
    },
    setVibe(patch) {
      const prev = vibe;
      vibe = mergeVibe(vibe, patch);
      if (patch.mood && patch.mood !== prev.mood && !patch.standard) {
        vibe.standard = standardsFor(vibe.mood)[0]!.id;
      }
      // A new song for the room: it anchors the radio and plays next.
      if (vibe.standard !== prev.standard) {
        reanchor();
        cue(resolveStandard().id);
      } else if (Math.abs(vibe.bpm - rotationBpm) > 6) {
        // The tempo moved far from the rotation's (a slider drag adds up): pick songs for the new one.
        reanchor();
      }
      if (vibe.bpm !== prev.bpm) glideTempo(vibe.bpm, 1.5);
      if (vibe.warmth !== prev.warmth) {
        warmth.frequency.rampTo(warmthHz(vibe.warmth), 0.4);
        crackleWarmth.frequency.rampTo(warmthHz(vibe.warmth), 0.4);
      }
      if (patch.mix) applyMix();
      if (vibe.room !== prev.room) reverbReturn.volume.rampTo(roomReturnDb(vibe.room), 0.4);
      if (vibe.wobble !== prev.wobble) {
        const w = wobbleDepths(vibe.wobble);
        keysWobble.depth.rampTo(w.keys, 0.4);
        mixWobble.depth.rampTo(w.mix, 0.4);
        mixWobble.wet.value = w.mix > 0 ? 1 : 0;
        flutter.depth.rampTo(w.flutter, 0.4);
        flutter.wet.value = w.flutter > 0 ? 1 : 0;
      }
      if (patch.beds) BED_NAMES.forEach((n) => beds[n].setLevel(bedLevel(n)));
      if (vibe.keysTone !== prev.keysTone) {
        const old = keys;
        keys = createKeys(vibe.keysTone);
        keys.output.connect(keysTremolo);
        setTimeout(() => old.dispose(), 3000);
      }
      if (vibe.bassSound !== prev.bassSound) {
        const old = bass;
        bass = createBass(vibe.bassSound);
        bass.output.connect(bassIn);
        setTimeout(() => old.dispose(), 3000);
      }
      if (vibe.leadVoice !== prev.leadVoice) {
        const old = lead;
        lead = createLead(vibe.leadVoice, lite);
        lead.output.connect(leadClear);
        setTimeout(() => old.dispose(), 3000);
      }
      // A new Motif is picked up at the next Chorus.
      emit(snapshot(state.playing));
    },
    getVibe: () => vibe,
    cue,
    next() {
      song.moment("end");
    },
    moment(kind) {
      // A solo needs a soloist (the lead or the keys); keys only needs the keys.
      if (kind === "solo" && !vibe.parts.lead && !vibe.parts.keys) return;
      if (kind === "keys-only" && !vibe.parts.keys) return;
      song.moment(kind);
    },
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    pause() {
      if (paused || !state.playing) return;
      paused = true;
      pauseFade.gain.rampTo(0, PAUSE_FADE);
      // Once it's silent, hold the song's place and let the Beds go.
      pauseTimer = setTimeout(() => {
        pauseTimer = null;
        if (!paused) return;
        transport.pause();
        BED_NAMES.forEach((n) => beds[n].stop());
      }, PAUSE_FADE * 1000 + 50);
      emit({ paused });
    },
    resume() {
      if (!paused) return;
      paused = false;
      // Resumed during the fade: nothing stopped yet, just come back up.
      if (pauseTimer) clearTimeout(pauseTimer);
      pauseTimer = null;
      if (transport.state === "paused") transport.start("+0.05");
      BED_NAMES.forEach((n) => beds[n].start());
      pauseFade.gain.rampTo(1, PAUSE_FADE);
      emit({ paused });
    },
    setVolume(v) {
      volume = Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : volume;
      master.gain.rampTo(volumeGain(volume), 0.08);
      emit({ volume });
    },
    describe() {
      const s = snapshot(state.playing);
      const lineup = s.leadVoice ? `${s.lineup} with ${s.leadVoice}` : s.lineup;
      return `Lo-fi on the changes of ${s.standard.title} · ${s.keyName} · ${Math.round(vibe.bpm)} BPM · ${lineup}`;
    },
    dispose() {
      if (pauseTimer) clearTimeout(pauseTimer);
      transport.clear(loopId);
      transport.stop();
      transport.position = 0;
      listeners.clear();
      BED_NAMES.forEach((n) => beds[n].dispose());
      keys.dispose();
      lead.dispose();
      bass.dispose();
      drums.dispose();
      [
        keysTremolo, keysWobble, keysWowRate, leadClear, ...Object.values(channels),
        reverbSend, reverb, reverbReturn, bus, mixWobble, mixWowRate, flutter, crackleWarmth, warmth, tape, comp, limiter, pauseFade, master,
      ].forEach((n) => n.dispose());
    },
  };
}

/** Seconds the pause fades over, out and back in. */
const PAUSE_FADE = 0.5;

/** 0–1 volume → gain, squared so the low end of the slider is usable. */
export function volumeGain(v: number): number {
  const c = Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
  return c * c;
}

/** 0–1 warmth → lowpass cutoff, log-mapped 700 Hz–12 kHz. */
function warmthHz(w: number): number {
  const c = Math.min(1, Math.max(0, w));
  return Math.exp(Math.log(700) + c * (Math.log(12000) - Math.log(700)));
}
