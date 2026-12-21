/**
 * The Track engine: one Tone.js graph that plays procedural lo-fi jazz over
 * the Changes of a Standard.
 *
 * Each Song comes from a Song sheet (its Standard, Hook, tempo, swing and
 * Bounce; the band writes its own from the Song's seed until a Setlist hands
 * it one) and plays its Vamps through a Section plan. Every bar, a loop on
 * the transport picks the bar's chords (the Song's own Substitutions, the
 * same on every pass), reads the Groove that the Song's Bounce picks for
 * where the drums, keys and bass land, and schedules them with swing and
 * humanized timing. At the top of each Section the Lead plans it: the Hook
 * exactly as written, and its answers. Beds (recorded rain, crackle,
 * fireplace) run off the beat clock, after the mix bus.
 *
 *   keys ─ EQ (150 Hz–6 kHz) ─ wow ─ pump ─┐
 *   bass ─ low-pass 300 Hz ────────────────┤
 *   drums ─ 12-bit crush ─ saturation ─────┼─▶ wow ─ flutter ─▶ warmth low-pass ─▶ tape ─▶ comp ─┬─▶ limiter ─▶ out
 *   lead ─ low cut ─ pump ─────────────────┘        (reverb send)                               │
 *   crackle Bed ─ its own low-pass ────────────────────────────────────────────────────────────┤
 *   other Beds ─────────────────────────────────────────────────────────────────────────────────┘
 *
 * The pump ducks the keys and the Lead a few dB at each kick. The wow's
 * rate drifts, so the wobble never repeats the same way twice.
 */

import * as Tone from "tone";
import { KEY_NAMES, chordName, chordTones, type Bar } from "./chords";
import { BED_NAMES, createBed, type Bed, type BedName, type BedStatus } from "./beds";
import { planLeadSection, randomMotif, refitLead, sanitizeMotif, type LeadBar, type Motif } from "./motif";
import {
  EXPRESSION_DEFAULTS,
  WOW,
  buildDepth,
  busLevelDb,
  calmness,
  drumFill,
  keysFillScale,
  sectionIntensity,
  turnaroundScale,
  laidBackMs,
  roomReturnDb,
  wobbleDepths,
} from "./expression";
import { createRotation, type Rotation } from "./rotation";
import { createRng } from "./rng";
import { createSong, type MomentKind, type Song } from "./song";
import { SECTION_LABEL, hookBar, sectionLift, textureAt, songBars, type SectionName } from "./arrangement";
import {
  pinBar,
  planSong,
  recolourSong,
  replaySong,
  sectionBars,
  sectionBarsFrom,
  sectionChart,
  sectionLeadBars,
  sectionVamp,
  sectionVampBar,
  songRecord,
  type BarChoice,
  type SongPlan,
  type SongRecord,
  type VampChartBar,
} from "./sections";
import { bridgeGlide, followRoom, songSeed, songSheet, type RoomCentre, type SongSheet } from "./sheet";
import { getStandard, standardsFor, type Mood, type Standard } from "./standards";
import { endingEvents, SEGUE_CHORD, segueEvents, slotToSeconds, slotsToSeconds, type NoteEvent } from "./theory";
import { BEAT_VOICES, kitFor, type BeatVoice, type KitChoice } from "./beat";
import {
  DEFAULT_BOUNCE,
  DEFAULT_SWING_STYLE,
  eighthSwing,
  grooveBass,
  grooveDrums,
  grooveFor,
  grooveKeys,
  grooveSwing,
  stepSeconds,
  type StepEvent,
  type SwingStyle,
} from "./groove";
import { DEFAULT_BASS, DEFAULT_KEYS, DEFAULT_LEAD } from "./instruments";
import {
  createBass,
  createDrumKit,
  createKeys,
  createLead,
  type BassSound,
  type KeysTone,
  type KitName,
  type LeadVoice,
  type Voice,
} from "./voices";
import { createJam, type Jam, type JamSettings } from "./jam";

export type { MomentKind } from "./song";
export type PartName = "keys" | "bass" | "drums" | "lead";

/**
 * A Song handed to the band from outside (the Setlist): its sheet, and for a
 * Song played again (a Liked Song) the record that replays it exactly.
 */
export type SongPick = { sheet: SongSheet; replay?: undefined } | { sheet?: undefined; replay: SongRecord };

/**
 * Where the band gets its next Song when nothing was cued (a Setlist): it
 * answers at once, or null. `giveBack` takes back a pick the band took but
 * won't play (a Song cued over it, or the radio stopped), so it isn't lost.
 */
export interface SongSource {
  (): SongPick | null;
  giveBack?(pick: SongPick): void;
}

export interface Vibe {
  /** The room's Standard id (the radio's anchor). Unknown ids fall back to the mood's first Standard. */
  standard: string;
  mood: Mood;
  /** Tonic pitch class to play in, or null for the Standard's usual key. */
  key: number | null;
  /** The room's tempo: each Song plays within ±8 of it (inside 70–92). */
  bpm: number;
  /**
   * The room's swing, as where the offbeat lands (0.54 near-straight … 0.67
   * triplet); each Song swings a touch either side of it. Each Groove swings
   * by its own amount, moved by how far the Song's sits from the default.
   * Bossa plays its own 0.52.
   */
  swing: number;
  /** The room's swing style ("16th": MPC swing, only the e and a move; "8th": the & moves); about one Song in four plays the other. */
  swingStyle: SwingStyle;
  /** The room's Bounce, 0 straight-ahead … 5 bounciest: each Song's is within 1 of it, and picks the Groove. */
  bounce: number;
  /** 0 = dark and muffled, 1 = open. */
  warmth: number;
  /** Busy-ness, 0–1: how many notes each player plays in a bar. */
  density: number;
  /** Colour, 0 plain … 1 jazzy: how far the band extends and reharmonizes the Changes. Heard within a bar or two. */
  colour: number;
  keysTone: KeysTone;
  leadVoice: LeadVoice;
  bassSound: BassSound;
  /** The Hook every Song states; null rolls a fresh one per Song. */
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
  /** 0 hushed … 1 cooking; each Song's Sections move the band around it. */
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
  /** 0 lively … 1 deep focus: how often something new happens in the band, how much each Song builds, and which Section plans it favours. */
  focus: number;
  /** Which kit the drums play; auto picks brushes for ballads and a hushed band. */
  kit: KitChoice;
}

export const DEFAULT_VIBE: Vibe = {
  standard: "autumn-leaves",
  mood: "minor",
  key: null,
  bpm: 85,
  swing: 0.6,
  swingStyle: DEFAULT_SWING_STYLE,
  bounce: DEFAULT_BOUNCE,
  warmth: 0.45,
  density: 0.4,
  colour: 0.4,
  keysTone: DEFAULT_KEYS,
  leadVoice: DEFAULT_LEAD,
  bassSound: DEFAULT_BASS,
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
  kit: "auto",
};

/** One Section of the playing Song's plan, for the Radio. */
interface SectionInfo {
  name: SectionName;
  /** "Intro", "A", "B", "A′" or "Outro". */
  label: string;
  bars: number;
  /** The Song bar it starts on: names the Section, since the long plan plays B and A′ twice. */
  start: number;
}

export interface EngineState {
  playing: boolean;
  standard: { id: string; title: string };
  /** The Song sheet's title, if it has one. */
  title: string | null;
  /** The playing Song's seed (with its Standard, it names the Song). */
  seed: number;
  keyName: string;
  /** The playing Song's tempo. */
  bpm: number;
  /** The playing Song's Section plan, and which Section is playing (its index). */
  sections: SectionInfo[];
  section: number;
  /** Bar within the Section, 1-based for display, and the Section's length. */
  bar: number;
  bars: number;
  /** Bar within the whole Song, 1-based, and the Song's length. */
  songBar: number;
  songBars: number;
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
  /** Whether a solo asked for now still has a B or A′ to take in this Song. */
  soloSlot: boolean;
  /** The song coming next, once one is cued or the band has picked it (ending, or segueing out of this one); `liked`: a Liked Song played again. */
  upNext: { id: string; title: string; tempo: number; liked: boolean } | null;
  stay: boolean;
  /** Paused by the listener: silent, holding its place in the song. */
  paused: boolean;
  /** Master volume, 0–1, over the band and the Beds. */
  volume: number;
  /** The Vamp the playing Section loops, as the band plays it, bar by bar, with each bar's options and pin. */
  chart: VampChartBar[];
  /** Which of the Song's Vamps `chart` is (0 the main one, 1 the second), for pinning its bars. */
  chartVamp: number;
  /** The bar of `chart` playing now (0-based), or -1. */
  chartBar: number;
  /** The tonic pitch class the band plays in, for naming chords. */
  keyPc: number;
  /** PROTOTYPE (Jam): the playing Song is minor. */
  minor: boolean;
  /** PROTOTYPE (Jam): the pitch classes of the chord sounding now (it changes mid-bar in a two-chord bar). */
  chordTones: number[];
  /** PROTOTYPE (Jam): the listener is playing along. */
  jamming: boolean;
}

export interface TrackEngine {
  start(): Promise<void>;
  stop(): void;
  setVibe(patch: Partial<Vibe>): void;
  getVibe(): Vibe;
  getState(): EngineState;
  subscribe(listener: (s: EngineState) => void): () => void;
  /** Play this Standard next: the band lands on the tonic at the next bar, then starts it. */
  cue(standard: string): void;
  /** Play this Song next (a Liked Song, say), the same way. */
  cueSong(pick: SongPick): void;
  /**
   * Where the band gets its next Song when nothing was cued: a Setlist. It
   * answers at once, or null, and then the band writes its own sheet.
   */
  setSongSource(source: SongSource | null): void;
  /** The record that plays the Song the listener hears again exactly. */
  playingSong(): SongRecord;
  /**
   * Pin bar `bar` of Vamp `vamp` to one of its options for the rest of this
   * Song (`"pick"` unpins it: the band's pick again). Heard the next time the
   * band reaches that bar; the bar sounding now never changes.
   */
  pin(vamp: number, bar: number, choice: BarChoice): void;
  /** Skip: land on the tonic at the next bar and move on a bar later. */
  next(): void;
  /** A one-off moment from the next bar: a solo, keys only, or end the song now. */
  moment(kind: MomentKind): void;
  /** Fade everything out (band and Beds) and hold the song where it is. */
  pause(): void;
  /** Fade back in where the song left off. */
  resume(): void;
  /**
   * Keep the audio context awake (a chime ringing, a timer about to end)
   * while the band is paused; the returned release lets it sleep again once
   * nothing else holds it.
   */
  hold(): () => void;
  /** Master volume, 0–1, over the band and the Beds. */
  setVolume(v: number): void;
  /** One readable line for the Radio's clipboard copy. */
  describe(): string;
  /**
   * PROTOTYPE (Jam): the listener sits in. While on, the Lead lays out (and
   * comes back at the next Section after), nobody plays the Hook, the keys
   * comp around a busy line, and the Track stays on the Song.
   */
  jam(on: boolean): void;
  /** PROTOTYPE (Jam): play the listener's notes (MIDI) now. */
  jamPlay(midi: number[]): void;
  jamSet(patch: Partial<JamSettings>): JamSettings;
  /** PROTOTYPE (Jam): whether the listener's chosen voice has its samples. */
  jamReady(): boolean;
  dispose(): void;
}

const LINEUPS = ["solo", "solo", "duet", "trio", "quartet"] as const;
const jitter = (rng: () => number, ms: number) => ((rng() * 2 - 1) * ms) / 1000;
const midiToNote = (m: number) => Tone.Frequency(m, "midi").toNote();

export function mergeVibe(base: Vibe, patch: Partial<Vibe>): Vibe {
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
  const warmth = new Tone.Filter({ type: "lowpass", frequency: warmthHz(vibe.warmth), rolloff: -12, Q: 0.4 }).connect(tape);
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
  const crackleWarmth = new Tone.Filter({ type: "lowpass", frequency: crackleHz(vibe.warmth), rolloff: -24, Q: 0.4 }).connect(limiter);
  const BUS_GAIN = 0.9;
  // A phone skips the whole-mix wow and flutter: two modulated delay lines on every sample of the mix.
  const bus = new Tone.Gain(BUS_GAIN).connect(lite ? warmth : mixWobble);

  const reverb = new Tone.Reverb({ decay: 1.6, preDelay: 0.02, wet: 1 });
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
  const applyMix = () => (Object.keys(channels) as PartName[]).forEach((p) => channels[p].volume.rampTo(mixDb(p), 0.15));
  applyMix();

  // The pump: the keys and the Lead dip a few dB at each kick and swell back.
  const keysPump = new Tone.Gain(1).connect(channels.keys);
  const leadPump = new Tone.Gain(1).connect(channels.lead);
  const PUMP_GAIN = Tone.dbToGain(-3.5);
  const pump = (at: number) => {
    for (const g of [keysPump.gain, leadPump.gain]) {
      g.setValueAtTime(1, at);
      g.linearRampToValueAtTime(PUMP_GAIN, at + 0.01);
      g.linearRampToValueAtTime(1, at + 0.25);
    }
  };
  // A phone skips the whole mix's wow, so there the keys carry it.
  const keysWowDepth = (w: number) => (lite ? wobbleDepths(w).mix : wobbleDepths(w).keys);
  const keysWobble = new Tone.Vibrato({ depth: keysWowDepth(vibe.wobble) }).connect(keysPump);
  keysWobble.wet.value = keysWowDepth(vibe.wobble) > 0 ? 1 : 0;
  const keysWowRate = new Tone.LFO({ frequency: WOW.keys.drift, min: WOW.keys.min, max: WOW.keys.max })
    .connect(keysWobble.frequency)
    .start();
  // The keys' EQ: out of the bass's way below, the harsh top rolled off.
  const keysLowpass = new Tone.Filter({ type: "lowpass", frequency: 6000, rolloff: -12 }).connect(keysWobble);
  const keysIn = new Tone.Filter({ type: "highpass", frequency: 150, rolloff: -12 }).connect(keysLowpass);
  // Keep the Lead clear of the bass's low end so it doesn't get washed out.
  const leadClear = new Tone.Filter({ type: "highpass", frequency: 240, rolloff: -12 }).connect(leadPump);

  /** A Bed's level as played: a phone's small, bright speaker makes crackle and fire harsh, so they play at half. */
  const bedLevel = (n: BedName) => vibe.beds[n] * (lite && (n === "crackle" || n === "fireplace") ? 0.5 : 1);

  // --- instruments --------------------------------------------------------
  let keys: Voice = createKeys(vibe.keysTone);
  keys.output.connect(keysIn);
  let lead: Voice = createLead(vibe.leadVoice, lite);
  lead.output.connect(leadClear);
  // PROTOTYPE (Jam): the listener's Instrument sits in the Lead's seat, through its chain.
  // Built on the first Jam: its samples and wobble stay out of every other listener's engine.
  let jamVoice: Jam | null = null;
  const jamFor = (): Jam => {
    if (!jamVoice) {
      jamVoice = createJam();
      jamVoice.output.connect(leadClear);
    }
    return jamVoice;
  };
  let jamming = false;
  /** The Lead stays out from a Jam's start to the first Section after it ends. */
  let leadHeld = false;

  // A phone's speaker can't play a bass note's fundamental (it hums), so there the bass
  // loses its sub, gains its octave overtone (the ear hears the note from it), and lifts
  // where a small speaker still answers. Desktop goes straight to its channel.
  const bassLowpass = new Tone.Filter({ type: "lowpass", frequency: 300, rolloff: -24 });
  bassLowpass.connect(lite ? phoneBass(channels.bass) : channels.bass);
  const bassIn: Tone.InputNode = bassLowpass;
  let bass: Voice = createBass(vibe.bassSound);
  bass.output.connect(bassIn);

  // The drums, dusted: a 12-bit crush and light saturation, each mixed in part.
  const drumSaturation = new Tone.Distortion(0.15).connect(channels.drums);
  drumSaturation.wet.value = 0.3;
  const drumCrush = new Tone.BitCrusher(12).connect(drumSaturation);
  drumCrush.wet.value = 0.35;
  const drums = createDrumKit(drumCrush);
  /** The kit playing now (shown on the Radio, used by the ending). */
  let kitNow: KitName = "beat";

  // --- Beds -----------------------------------------------------------------
  const beds = Object.fromEntries(BED_NAMES.map((n) => [n, createBed(n, n === "crackle" ? crackleWarmth : limiter)])) as Record<
    BedName,
    Bed
  >;
  const bedStatuses = () => Object.fromEntries(BED_NAMES.map((n) => [n, beds[n].status()])) as Record<BedName, BedStatus>;

  // --- song position --------------------------------------------------------
  const rng = createRng((Date.now() & 0xffff) ^ 0x5eed);
  /** The room's centre, which each Song's tempo, swing and Bounce vary around. */
  const centreOf = (v: Vibe): RoomCentre => ({ bpm: v.bpm, swing: v.swing, swingStyle: v.swingStyle, bounce: v.bounce });
  /** A Song ready to play: its Standard, its sheet and its seed (and, played again, its record). */
  interface Planned {
    standard: Standard;
    sheet: SongSheet;
    seed: number;
    replay?: SongRecord;
    /** The pick it came from, when the band took it from the Song source (given back if it won't play). */
    taken?: SongPick;
    /** The band wrote the sheet itself (a cued Standard): it takes up a new room Motif as its Hook. */
    written?: boolean;
  }
  /**
   * The band writes a Song's sheet itself from a fresh seed, around the
   * room's centre: the room's Motif as its Hook if it has one, else a fresh one.
   */
  const writeSheet = (s: Standard): Planned => {
    const seed = songSeed(rng);
    const dice = createRng(seed ^ 0x51ee7);
    const hook = sanitizeMotif(vibe.motif) ?? randomMotif(dice);
    return { standard: s, sheet: songSheet(s.id, centreOf(vibe), hook, dice), seed, written: true };
  };
  const planFor = (p: Planned) =>
    p.replay ? replaySong(p.standard, p.replay) : planSong(p.standard, p.sheet, p.seed, vibe.focus, vibe.colour);
  /** A Song handed in from outside, or null if its Standard isn't known. */
  const plannedFrom = (pick: SongPick): Planned | null => {
    if (pick.replay) {
      const s = getStandard(pick.replay.sheet.standard);
      return s ? { standard: s, sheet: pick.replay.sheet, seed: pick.replay.seed, replay: pick.replay } : null;
    }
    const s = getStandard(pick.sheet.standard);
    return s ? { standard: s, sheet: pick.sheet, seed: songSeed(rng) } : null;
  };
  let songSource: SongSource | null = null;
  /** A Song taken from the source that won't play after all goes back to it. */
  const giveBack = (p: Planned | null) => {
    if (!p?.taken) return;
    try {
      songSource?.giveBack?.(p.taken);
    } catch {
      // A Setlist that fails never silences the band.
    }
  };

  let playingStandard: Standard = resolveStandard();
  let songPlan: SongPlan = planFor(writeSheet(playingStandard));
  let song: Song = createSong(songPlan.sections);
  /** The playing Song is a Liked Song played again: it keeps its exact sheet. */
  let replaying = false;
  /**
   * The next Song is scheduled a lookahead before it sounds: until then the
   * listener still hears this one (its Standard and plan), and a like or pin
   * acts on it.
   */
  let heardPrev: { plan: SongPlan; standard: Standard } | null = null;
  const heardPlan = () => heardPrev?.plan ?? songPlan;
  transport.bpm.value = songPlan.sheet.tempo;
  /** Where the band is: the Section and bar last scheduled (−1 outside the tune). */
  let sectionNow = -1;
  let barNow = -1;
  /** The playing Section's chords bar by bar, what the Lead does in each, and where its solo plays. */
  let secBars: Bar[] = [];
  let secLead: LeadBar[] = [];
  let soloSpanNow: Parameters<typeof sectionLeadBars>[2] = null;
  /** What the Radio's chord strip shows: the Vamp the Section loops, named in the key. */
  let chart: VampChartBar[] = [];
  let chartBar = -1;
  let leadPlan: { perBar: NoteEvent[][]; leadBusy: boolean[] } | null = null;
  let lastVoicing: number[] | null = null;
  /** The keys pushed the coming bar's chord early, on the & of 4: that bar skips its downbeat. */
  let pushedIn = false;
  /** The room's own song anchors the radio's style. */
  let rotation: Rotation = createRotation(playingStandard, vibe.bpm, rng);
  /** The tempo the rotation's pool was picked for. */
  let rotationBpm = vibe.bpm;
  const reanchor = () => {
    rotation = createRotation(resolveStandard(), vibe.bpm, rng);
    rotationBpm = vibe.bpm;
  };
  /** A song asked for (by the room or by hand), played after this one ends. */
  let queued: Planned | null = null;
  /** Picked when the ending or the Segue starts, so the Radio can say what's next. */
  let upNext: Planned | null = null;

  function resolveStandard(): Standard {
    const s = getStandard(vibe.standard);
    return s ?? standardsFor(vibe.mood)[0]!;
  }
  const playKey = () => vibe.key ?? playingStandard.key;
  const mood = () => playingStandard.mood;
  const feel = () => playingStandard.feel;
  const sheet = () => songPlan.sheet;
  const grooveNow = () => grooveFor(sheet().bounce);
  /** Where the offbeats land: the Groove's own swing, moved by the Song's. */
  const swingNow = () => (feel() === "bossa" ? 0.52 : grooveSwing(grooveNow(), sheet().swing));
  const swingStyle = () => sheet().swingStyle;
  /** The eighth-note parts (the Lead, the ending, the Segue) stay straight under 16th swing. */
  const slotSwing = () => eighthSwing(swingNow(), swingStyle());

  /** The next Song: one asked for, else the Setlist's, else the band's own from the rotation. */
  const pickNext = (): Planned => {
    const asked = queued;
    queued = null;
    if (asked) return asked;
    let fromSource: Planned | null = null;
    try {
      const pick = songSource?.();
      const p = pick ? plannedFrom(pick) : null;
      fromSource = p && { ...p, taken: pick! };
    } catch {
      // A Setlist that fails never silences the band.
    }
    return fromSource ?? writeSheet(getStandard(rotation.next(playingStandard.id)) ?? playingStandard);
  };
  /**
   * Start a Song from the top. After an ending the band comes back in one
   * player per bar; after a Segue (`carryOn`) everyone simply keeps playing.
   */
  const startSong = (next: Planned, time: number, carryOn = false) => {
    const was = { plan: songPlan, standard: playingStandard };
    heardPrev = was;
    Tone.getDraw().schedule(() => {
      if (heardPrev === was) heardPrev = null;
    }, time);
    playingStandard = next.standard;
    songPlan = planFor(next);
    replaying = !!next.replay;
    song = createSong(songPlan.sections);
    sectionNow = -1;
    barNow = -1;
    chart = sectionChart(songPlan, 0, playKey());
    chartBar = -1;
    leadPlan = null;
    upNext = null;
    if (!carryOn) {
      lastVoicing = null;
      pushedIn = false;
      playing.clear();
    }
    transport.bpm.cancelScheduledValues(time);
    glideTempo(songPlan.sheet.tempo, 0.2, time);
  };

  /**
   * Parts actually playing. Wanted parts that are off leave at once; parts
   * that are switched on join **one per bar**, in band order, like a count-in
   * (or all at once with `all`, as the first Section after the Intro starts).
   * So a whole lineup arriving at once (a fast stream) still enters musically.
   */
  const ENTRY_ORDER: PartName[] = ["keys", "bass", "drums", "lead"];
  const playing = new Set<PartName>();
  /** Keys only: the others drop out, the keys come in if they weren't playing. */
  const advanceLineup = (keysOnly = false, all = false) => {
    if (keysOnly && vibe.parts.keys) {
      playing.clear();
      playing.add("keys");
      return;
    }
    for (const p of [...playing]) if (!vibe.parts[p]) playing.delete(p);
    for (const p of ENTRY_ORDER.filter((x) => vibe.parts[x] && !playing.has(x))) {
      playing.add(p);
      if (!all) break;
    }
  };
  const liveParts = () => ENTRY_ORDER.filter((p) => playing.has(p));

  function snapshot(
    isPlaying: boolean,
  ): Omit<EngineState, "chord" | "section" | "bar" | "bars" | "songBar" | "chartBar" | "phase" | "moment" | "chordTones"> {
    const parts = liveParts();
    // The Song the listener hears names the state (the next may be scheduled already).
    const heard = heardPlan();
    const heardStandard = heardPrev?.standard ?? playingStandard;
    const next = upNext ?? queued;
    return {
      playing: isPlaying,
      standard: { id: heardStandard.id, title: heardStandard.title },
      title: heard.sheet.title ?? null,
      seed: heard.seed,
      keyName: `${KEY_NAMES[playKey()]} ${mood()}`,
      bpm: Math.round(heard.sheet.tempo),
      sections: heard.sections.map((s) => ({ name: s.name, label: SECTION_LABEL[s.name], bars: s.bars, start: s.start })),
      songBars: songBars(heard.sections),
      lineup: LINEUPS[parts.length]!,
      liveParts: parts,
      leadVoice: vibe.parts.lead ? vibe.leadVoice : null,
      motif: vibe.parts.lead ? sheet().hook : null,
      beds: bedStatuses(),
      soloSlot: song.soloSlot(vibe.stay),
      upNext: next
        ? {
            id: next.standard.id,
            title: next.sheet.title ?? next.standard.title,
            tempo: Math.round(next.sheet.tempo),
            liked: !!next.replay,
          }
        : null,
      stay: vibe.stay,
      paused,
      volume,
      chart,
      chartVamp: sectionVamp(songPlan, Math.max(0, sectionNow)),
      keyPc: playKey(),
      minor: mood() === "minor",
      jamming,
    };
  }
  let state: EngineState = {
    ...snapshot(false),
    chord: "",
    section: 0,
    bar: 0,
    bars: songPlan.sections[0]?.bars ?? 0,
    songBar: 0,
    chartBar: -1,
    phase: "tune",
    moment: null,
    chordTones: [],
  };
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

  /** The Section after `i` in play: round again from the first A when staying instead of the Outro. */
  const sectionAfter = (i: number): number => {
    const all = songPlan.sections;
    const j = i + 1;
    if (j < all.length && !(vibe.stay && all[j]!.name === "outro")) return j;
    return Math.max(
      0,
      all.findIndex((s) => s.name === "A"),
    );
  };
  const planLead = () => {
    const style = { talk: vibe.leadTalk, roam: vibe.leadRoam, turnaround: turnaroundScale(vibe.focus) };
    leadPlan = planLeadSection(sheet().hook, secBars, secLead, playKey(), mood(), vibe.density, songPlan.rng, style);
  };
  /** The top of a Section: its chords, what the Lead does where, and the Vamp on the Radio. */
  const startSection = (i: number, soloSpan: typeof soloSpanNow) => {
    sectionNow = i;
    soloSpanNow = soloSpan;
    secBars = sectionBars(songPlan, i).played;
    secLead = sectionLeadBars(songPlan, i, soloSpan);
    chart = sectionChart(songPlan, i, playKey());
    planLead();
    leadHeld = jamming;
  };
  /**
   * A solo asked mid-Section: from bar `from` the Lead takes the solo's bars,
   * keeping what it has already played and the Hook's statements.
   */
  const soloFrom = (soloSpan: typeof soloSpanNow, from: number) => {
    soloSpanNow = soloSpan;
    const fresh = sectionLeadBars(songPlan, sectionNow, soloSpan);
    secLead = secLead.map((b, i) => (i < from ? b : (fresh[i] ?? b)));
    const before = leadPlan;
    planLead();
    if (before && leadPlan) {
      leadPlan = {
        perBar: leadPlan.perBar.map((bar, i) => (i < from ? (before.perBar[i] ?? bar) : bar)),
        leadBusy: leadPlan.leadBusy.map((busy, i) => (i < from ? (before.leadBusy[i] ?? busy) : busy)),
      };
    }
  };
  /**
   * The Song's chords changed mid-Section (a Colour change, a pin): heard from
   * the next bar, never the one already scheduled. The Lead keeps its line,
   * re-fitted to the new chords; the Hook stays as written.
   */
  const replanFromNextBar = () => {
    if (sectionNow < 0 || barNow < 0) {
      chart = sectionChart(songPlan, Math.max(0, sectionNow), playKey());
      return;
    }
    const from = barNow + 1;
    secBars = sectionBarsFrom(songPlan, sectionNow, secBars, from);
    const fresh = sectionLeadBars(songPlan, sectionNow, soloSpanNow);
    secLead = secLead.map((b, i) => (i < from ? b : (fresh[i] ?? b)));
    chart = sectionChart(songPlan, sectionNow, playKey());
    if (leadPlan) leadPlan = { ...leadPlan, perBar: refitLead(leadPlan.perBar, secBars, playKey(), from, secLead) };
  };
  /** The Colour moved: the Song picks its Substitutions again (pinned bars stay), heard from the next bar. */
  const recolour = () => {
    songPlan = recolourSong(songPlan, vibe.colour);
    replanFromNextBar();
  };

  type Play = (notes: string[], dur: number, time: number, vel: number) => void;
  const playBassNotes: Play = (n, d, t, v) => bass.play([n[0]!], d, t, v);
  /** `part` sets how far behind the drums it sits when the band plays laid back. */
  const voiceReady = (part: PartName) => (part === "keys" ? keys : part === "bass" ? bass : part === "lead" ? lead : null)?.ready() ?? true;
  const scheduleNotes = (events: NoteEvent[], barTime: number, bpm: number, play: Play, jitterMs: number, part: PartName) => {
    // A sampled voice still downloading sits out; it comes in on the first bar after it's ready.
    if (!voiceReady(part)) return;
    const swing = slotSwing();
    playAt(
      events.map((e) => ({
        at: barTime + slotToSeconds(e.slot, bpm, swing),
        dur: slotsToSeconds(e.length, bpm),
        notes: e.notes,
        velocity: e.velocity,
        strumMs: e.strumMs,
      })),
      play,
      jitterMs,
      part,
    );
  };
  /** Groove notes, placed by sixteenth step with the Song's swing style. */
  const scheduleSteps = (events: StepEvent[], barTime: number, bpm: number, play: Play, jitterMs: number, part: PartName) => {
    if (!voiceReady(part)) return;
    const swing = swingNow();
    playAt(
      events.map((e) => ({
        at: barTime + stepSeconds(e.step, bpm, swing, swingStyle()),
        dur: (e.steps * 60) / bpm / 4,
        notes: e.notes,
        velocity: e.velocity,
        strumMs: e.strumMs,
      })),
      play,
      jitterMs,
      part,
    );
  };
  function playAt(
    notes: { at: number; dur: number; notes: number[]; velocity: number; strumMs?: number }[],
    play: Play,
    jitterMs: number,
    part: PartName,
  ) {
    const behind = laidBackMs(part, vibe.laidBack) / 1000;
    for (const e of notes) {
      const base = e.at + behind + jitter(rng, jitterMs);
      if (e.strumMs && e.notes.length > 1) {
        const step = e.strumMs / 1000 / (e.notes.length - 1);
        e.notes.forEach((n, i) => play([midiToNote(n)], e.dur - i * step, base + i * step, e.velocity * (1 - i * 0.04)));
      } else {
        play(e.notes.map(midiToNote), e.dur, base, e.velocity);
      }
    }
  }

  function cue(id: string) {
    const s = getStandard(id);
    if (!s) return;
    if (upNext) {
      // Already ending: that song comes next instead.
      giveBack(upNext);
      upNext = writeSheet(s);
    } else if (s.id === playingStandard.id) {
      // The song already playing: stay on it (undo an earlier cue's wrap-up).
      if (queued) song.unwrap();
      queued = null;
    } else {
      queued = writeSheet(s);
      song.wrapUp(true);
    }
    emit(snapshot(state.playing));
  }

  function cueSong(pick: SongPick) {
    const p = plannedFrom(pick);
    if (!p) return;
    if (upNext) {
      giveBack(upNext);
      upNext = p;
    } else {
      queued = p;
      song.wrapUp(true);
    }
    emit(snapshot(state.playing));
  }

  /** The ending's two bars: everyone lands on the tonic together, easing the tempo, then it rings. */
  const playEnding = (step: number, time: number, bpm: number) => {
    pushedIn = false;
    if (step > 0) return;
    if (!upNext) upNext = pickNext();
    const barSeconds = (4 * 60) / bpm;
    glideTempo(sheet().tempo * 0.86, barSeconds * 1.5, time);
    const end = endingEvents(mood() === "minor", playKey(), lastVoicing);
    if (playing.has("keys")) scheduleNotes(end.keys, time, bpm, keys.play, 0, "keys");
    if (playing.has("bass")) scheduleNotes(end.bass, time, bpm, playBassNotes, 0, "bass");
    if (playing.has("lead")) scheduleNotes(end.lead, time, bpm, lead.play, 0, "lead");
    if (playing.has("drums")) {
      for (const d of end.drums) {
        const voice: BeatVoice =
          d.voice === "swish" ? "openhat" : BEAT_VOICES.includes(d.voice as BeatVoice) ? (d.voice as BeatVoice) : "ride";
        drums.play(voice, kitNow, time + jitter(rng, 4), d.velocity);
      }
    }
  };

  /**
   * The Segue's bridge bar, the Outro's last: the keys hold the next Song's
   * dominant while the tempo glides to the next Song's. Its swing and Groove
   * start on the next downbeat.
   */
  const playSegue = (time: number, bpm: number): string => {
    // The bridge bar has no Groove: the next Song's first bar plays its downbeat.
    pushedIn = false;
    if (!upNext) upNext = pickNext();
    const glide = bridgeGlide(bpm, upNext.sheet);
    glideTempo(glide.to, glide.seconds, time);
    const nextKey = vibe.key ?? upNext.standard.key;
    const bridge = segueEvents(nextKey, lastVoicing);
    if (playing.has("keys")) {
      scheduleNotes(bridge.keys, time, bpm, keys.play, 0, "keys");
      lastVoicing = bridge.voicing;
    } else if (playing.has("bass")) {
      // No keys: the bass carries the bridge instead.
      scheduleNotes(bridge.bass, time, bpm, playBassNotes, 0, "bass");
    }
    return chordName(SEGUE_CHORD, nextKey);
  };

  /** The Hook played by the keys: each note raised by octaves until it sits above their comp. */
  const aboveComp = (events: NoteEvent[]): NoteEvent[] => {
    const top = Math.max(0, ...(lastVoicing ?? []));
    return events.map((e) => ({ ...e, notes: e.notes.map((n) => (n <= top ? n + 12 * Math.ceil((top + 1 - n) / 12) : n)) }));
  };

  const loopId = transport.scheduleRepeat(
    (time) => {
      // Nobody playing: a new song starts at once, no ending needed.
      if (queued && playing.size === 0) startSong(pickNext(), time);
      let plan = song.step(vibe.stay || jamming);
      if (plan.kind === "done") {
        startSong(upNext ?? pickNext(), time, plan.segue);
        plan = song.step(vibe.stay || jamming);
      }
      const bpm = transport.bpm.value;

      if (plan.kind === "segue") {
        advanceLineup();
        const chord = playSegue(time, bpm);
        Tone.getDraw().schedule(() => emit({ ...snapshot(true), phase: "segue", moment: null, chord, chartBar: -1 }), time);
        return;
      }
      if (plan.kind === "ending") {
        advanceLineup();
        playEnding(plan.step, time, bpm);
        Tone.getDraw().schedule(() => emit({ ...snapshot(true), phase: "ending", moment: null, chord: "", chartBar: -1 }), time);
        return;
      }
      if (plan.kind !== "tune") return;
      const section = songPlan.sections[plan.section]!;
      // The whole band is in by the first Section after the Intro.
      advanceLineup(plan.keysOnly, plan.bar === 0 && section.name !== "intro");
      if (plan.bar === 0 || plan.section !== sectionNow) startSection(plan.section, plan.soloSpan);
      else if (plan.soloSpan !== soloSpanNow) soloFrom(plan.soloSpan, plan.bar);
      barNow = plan.bar;
      chartBar = sectionVampBar(songPlan, plan.section, plan.bar);

      const texture = textureAt(section, plan.bar, songPlan.introHat);
      const sounding = (p: PartName) => playing.has(p) && !texture.out.includes(p);
      const bar = secBars[plan.bar]!;
      const nextBar = secBars[plan.bar + 1] ?? sectionBars(songPlan, sectionAfter(plan.section)).played[0]!;
      const key = playKey();
      const leadOn = sounding("lead") && !leadHeld;
      // With no lead playing, the keys take the solo, and play the Hook an octave above their comp.
      // A Jam has no Hook and no solo but the listener's, and the keys comp around a busy line.
      const keysSolo = plan.solo && !leadOn && !leadHeld && sounding("keys");
      const keysHook = !plan.solo && !leadOn && !leadHeld && sounding("keys") && hookBar(section, plan.bar);
      const leadBusy = jamming || ((leadOn || keysSolo || keysHook) && (leadPlan?.leadBusy[plan.bar] ?? false));
      // The intensity this bar: around the setting, shaped by the Section, lifted under a solo.
      const energy = Math.min(
        1,
        sectionIntensity(vibe.intensity, sectionLift(section, plan.bar), vibe.steady, buildDepth(vibe.focus)) + (plan.solo ? 0.15 : 0),
      );
      bus.gain.rampTo(BUS_GAIN * Tone.dbToGain(busLevelDb(energy)), 0.6, time);

      const groove = grooveNow();
      const count = plan.count;
      const line = leadPlan?.perBar[plan.bar] ?? [];
      if (sounding("keys")) {
        // Soloing keys comp themselves with shells under the line.
        const k = grooveKeys(bar, nextBar, key, lastVoicing, groove, count, {
          pushedIn,
          density: vibe.density,
          leadBusy,
          energy: keysSolo ? 0.1 : energy,
          fillScale: keysFillScale(vibe.focus),
          rng,
        });
        lastVoicing = k.lastVoicing;
        pushedIn = k.pushes;
        const comp = texture.keysUp ? k.events.map((e) => ({ ...e, notes: e.notes.map((n) => n + texture.keysUp) })) : k.events;
        scheduleSteps(comp, time, bpm, keys.play, 10, "keys");
        if (keysSolo) scheduleNotes(line, time, bpm, keys.play, 12, "keys");
        else if (keysHook) scheduleNotes(aboveComp(line), time, bpm, keys.play, 8, "keys");
      } else {
        pushedIn = false;
      }
      if (sounding("bass")) {
        scheduleSteps(
          grooveBass(bar, nextBar, key, groove, count, { density: vibe.density, energy, rng }),
          time,
          bpm,
          playBassNotes,
          6,
          "bass",
        );
      }
      if (playing.has("drums") && texture.drums !== "none") {
        const next = songPlan.sections[sectionAfter(plan.section)]!;
        const lastBar = plan.bar === section.bars - 1;
        // The Groove's drums: phrase ends fill (always into the Hook's return), and they settle before the Outro.
        const intoHook = lastBar && section.name !== "intro" && (next.name === "A" || next.name === "A2");
        // Phrases are counted from the Section's top, so fills end its 4-bar phrases whatever the Intro's length.
        const fill = texture.drums === "full" && drumFill(plan.bar, intoHook, vibe.focus, rng());
        const settle = next.name === "outro" && plan.bar >= section.bars - 4;
        // The kit follows the intensity setting, not the Sections, so it never switches mid-song.
        kitNow = kitFor(vibe.kit, feel(), vibe.intensity);
        const swing = swingNow();
        let hits = grooveDrums(groove, count, {
          energy,
          density: vibe.density,
          fill,
          settle,
          rng,
          calm: calmness(vibe.focus),
          built: section.name !== "intro",
        });
        // The Intro's soft hat alone; a thin B's kick alone.
        if (texture.drums === "hat") hits = hits.filter((h) => h.voice === "hat").map((h) => ({ ...h, velocity: h.velocity * 0.5 }));
        if (texture.drums === "kick") hits = hits.filter((h) => h.voice === "kick");
        for (const h of hits) {
          const at = time + stepSeconds(h.step, bpm, swing, swingStyle()) + (h.lateMs ?? 0) / 1000 + jitter(rng, 6);
          drums.play(h.voice, kitNow, at, h.velocity);
          if (h.voice === "kick") pump(at);
        }
      }
      if (leadOn && leadPlan) scheduleNotes(line, time, bpm, lead.play, 14, "lead");

      const chord = bar.map((c) => chordName(c, key)).join(" · ");
      const moment = plan.solo ? ("solo" as const) : plan.keysOnly ? ("keys-only" as const) : null;
      const shown = {
        section: plan.section,
        bar: plan.bar + 1,
        bars: plan.bars,
        songBar: plan.songBar + 1,
        chartBar,
        phase: "tune" as const,
        moment,
      };
      const tones = bar.map((c) => chordTones(c, key));
      Tone.getDraw().schedule(() => emit({ ...snapshot(true), ...shown, chord, chordTones: tones[0] ?? [] }), time);
      // A two-chord bar changes on beat 3.
      if (tones[1]) Tone.getDraw().schedule(() => emit({ chordTones: tones[1]! }), time + (2 * 60) / bpm);
    },
    "1m",
    0,
  );

  /**
   * Paused and silent, the audio context is suspended: otherwise every LFO,
   * wobble, reverb and the flute's breath keep computing silence, costing a
   * phone's battery about what playing does. Anything that sounds again
   * (Play, the jam keys, a timer's chime) wakes it first.
   */
  let holds = 0;
  const rest = () => {
    if (!paused || jamming || holds > 0) return;
    const raw = Tone.getContext().rawContext as AudioContext;
    if (raw.state === "running") void raw.suspend?.().catch(() => {});
  };
  // Waking outside a tap (a new room, an agent's Play, a timer) can be refused
  // by the browser: then the next tap anywhere on the page wakes it. A touch
  // only unlocks audio when the finger lifts (pointerup), so it keeps
  // listening until the audio is running or nothing wants sound any more.
  let onTap: (() => void) | null = null;
  const TAP_EVENTS = ["pointerdown", "pointerup", "keydown"] as const;
  const wake = () => {
    if (Tone.getContext().state === "running") return;
    void Tone.start().catch(() => {});
    if (onTap || typeof window === "undefined") return;
    const stop = () => {
      for (const e of TAP_EVENTS) window.removeEventListener(e, tap, true);
      onTap = null;
    };
    const tap = () => {
      if (Tone.getContext().state === "running" || (paused && !jamming && holds <= 0)) return stop();
      void Tone.start()
        .then(() => {
          if (Tone.getContext().state === "running") stop();
        })
        .catch(() => {});
    };
    onTap = tap;
    for (const e of TAP_EVENTS) window.addEventListener(e, tap, true);
  };

  return {
    hold() {
      holds++;
      wake();
      let held = true;
      return () => {
        if (!held) return;
        held = false;
        holds--;
        rest();
      };
    },
    async start() {
      await Tone.start();
      await reverb.ready;
      BED_NAMES.forEach((n) => beds[n].start());
      if (transport.state !== "started") {
        song = createSong(songPlan.sections);
        sectionNow = -1;
        barNow = -1;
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
      // Drop a pending switch and the ending's slow-down; a Song taken from the Setlist goes back to it.
      queued = null;
      giveBack(upNext);
      upNext = null;
      heardPrev = null;
      transport.bpm.cancelScheduledValues(0);
      transport.bpm.value = sheet().tempo;
      playing.clear();
      BED_NAMES.forEach((n) => beds[n].stop());
      emit({ ...snapshot(false), chord: "", section: 0, bar: 0, songBar: 0, chartBar: -1, phase: "tune", moment: null });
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
      // The room's centre moved: the playing Song (and the next, if picked or cued) follows it now.
      // A Liked Song played again keeps its exact sheet, as liked.
      const before = centreOf(prev);
      const after = centreOf(vibe);
      if (
        before.bpm !== after.bpm ||
        before.swing !== after.swing ||
        before.swingStyle !== after.swingStyle ||
        before.bounce !== after.bounce
      ) {
        const tempo = sheet().tempo;
        if (!replaying) songPlan = { ...songPlan, sheet: followRoom(songPlan.sheet, before, after) };
        const follow = (p: Planned): Planned => (p.replay ? p : { ...p, sheet: followRoom(p.sheet, before, after) });
        if (upNext) upNext = follow(upNext);
        if (queued) queued = follow(queued);
        if (sheet().tempo !== tempo) glideTempo(sheet().tempo, 1.5);
      }
      if (vibe.warmth !== prev.warmth) {
        warmth.frequency.rampTo(warmthHz(vibe.warmth), 0.4);
        crackleWarmth.frequency.rampTo(crackleHz(vibe.warmth), 0.4);
      }
      if (vibe.colour !== prev.colour) recolour();
      if (patch.mix) applyMix();
      if (vibe.room !== prev.room) reverbReturn.volume.rampTo(roomReturnDb(vibe.room), 0.4);
      if (vibe.wobble !== prev.wobble) {
        const w = wobbleDepths(vibe.wobble);
        keysWobble.depth.rampTo(keysWowDepth(vibe.wobble), 0.4);
        keysWobble.wet.value = keysWowDepth(vibe.wobble) > 0 ? 1 : 0;
        mixWobble.depth.rampTo(w.mix, 0.4);
        mixWobble.wet.value = w.mix > 0 ? 1 : 0;
        flutter.depth.rampTo(w.flutter, 0.4);
        flutter.wet.value = w.flutter > 0 ? 1 : 0;
      }
      if (patch.beds) BED_NAMES.forEach((n) => beds[n].setLevel(bedLevel(n)));
      if (vibe.keysTone !== prev.keysTone) {
        const old = keys;
        keys = createKeys(vibe.keysTone);
        keys.output.connect(keysIn);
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
      // A new Motif is the Hook from the next Song (one cued by the room before it arrived too).
      const motif = sanitizeMotif(vibe.motif);
      if (vibe.motif !== prev.motif && motif && queued?.written) queued = { ...queued, sheet: { ...queued.sheet, hook: motif } };
      emit(snapshot(state.playing));
    },
    getVibe: () => vibe,
    cue,
    cueSong,
    setSongSource(source) {
      songSource = source;
    },
    playingSong: () => songRecord(heardPlan()),
    pin(vamp, bar, choice) {
      // The next Song is scheduled but not heard yet: the pin is for the one still sounding.
      if (heardPrev) {
        heardPrev.plan = pinBar(heardPrev.plan, vamp, bar, choice);
        return;
      }
      const before = songPlan;
      songPlan = pinBar(songPlan, vamp, bar, choice);
      if (songPlan === before) return;
      replanFromNextBar();
      emit(snapshot(state.playing));
    },
    next() {
      song.wrapUp(true);
    },
    moment(kind) {
      // A solo needs a soloist (the lead or the keys); keys only needs the keys.
      if (kind === "solo" && !vibe.parts.lead && !vibe.parts.keys) return;
      if (kind === "keys-only" && !vibe.parts.keys) return;
      song.moment(kind);
    },
    getState: () => state,
    jam(on) {
      if (on === jamming) return;
      jamming = on;
      if (on) {
        wake();
        leadHeld = true;
        jamFor();
      } else {
        jamVoice?.hush();
        setTimeout(rest, 1500); // after the last note's release
      }
      emit({ jamming });
    },
    jamPlay(midi) {
      wake();
      jamFor().play(midi, 60 / transport.bpm.value);
    },
    jamSet(patch) {
      const j = jamFor();
      j.set(patch);
      return j.settings();
    },
    jamReady: () => jamVoice?.ready() ?? false,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    pause() {
      if (paused || !state.playing) return;
      paused = true;
      pauseFade.gain.rampTo(0, PAUSE_FADE);
      // Once it's silent, hold the song's place and let the Beds go.
      pauseTimer = setTimeout(
        () => {
          pauseTimer = null;
          if (!paused) return;
          transport.pause();
          BED_NAMES.forEach((n) => beds[n].stop());
          rest();
        },
        PAUSE_FADE * 1000 + 50,
      );
      emit({ paused });
    },
    resume() {
      if (!paused) return;
      paused = false;
      // Resumed during the fade: nothing stopped yet, just come back up.
      if (pauseTimer) clearTimeout(pauseTimer);
      pauseTimer = null;
      wake();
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
      return `Lo-fi on the changes of ${s.standard.title} · ${s.keyName} · ${s.bpm} BPM · ${lineup}`;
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
      jamVoice?.dispose();
      bass.dispose();
      drums.dispose();
      [
        keysIn,
        keysLowpass,
        keysWobble,
        keysWowRate,
        keysPump,
        leadClear,
        leadPump,
        bassLowpass,
        drumCrush,
        drumSaturation,
        ...Object.values(channels),
        reverbSend,
        reverb,
        reverbReturn,
        bus,
        mixWobble,
        mixWowRate,
        flutter,
        crackleWarmth,
        warmth,
        tape,
        comp,
        limiter,
        pauseFade,
        master,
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

/** The warmth setting's default: the mix's low-pass sits at 12 kHz there. */
const WARMTH_DEFAULT = 0.45;

/** 0–1 warmth → the mix's low-pass cutoff, log-mapped: 2.5 kHz (dark) … 12 kHz at the default … 20 kHz (open). */
function warmthHz(w: number): number {
  const c = Math.min(1, Math.max(0, Number.isFinite(w) ? w : WARMTH_DEFAULT));
  const logLerp = (a: number, b: number, t: number) => Math.exp(Math.log(a) + t * (Math.log(b) - Math.log(a)));
  return c <= WARMTH_DEFAULT
    ? logLerp(2500, 12000, c / WARMTH_DEFAULT)
    : logLerp(12000, 20000, (c - WARMTH_DEFAULT) / (1 - WARMTH_DEFAULT));
}

/** 0–1 warmth → the crackle Bed's own low-pass, log-mapped 700 Hz–12 kHz. */
function crackleHz(w: number): number {
  const c = Math.min(1, Math.max(0, w));
  return Math.exp(Math.log(700) + c * (Math.log(12000) - Math.log(700)));
}
