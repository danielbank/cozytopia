/**
 * Bridge from the generated program to the Track engine.
 *
 * Components send Vibe patches (`patchVibe`). The engine itself is created
 * only by a user gesture (`startAudio`), since browsers block audio until
 * then. Patches that arrive before that are merged and applied on creation.
 * Everything starts silent: Instruments and Beds join as their statements
 * arrive, and the engine brings parts in on the next bar line.
 */

import type { SongSource, TrackEngine, Vibe } from "@/music/engine";
import { DEFAULT_KEYS } from "@/music/instruments";
import { loadVolume, resumesAfterPause, saveVolume, type AudioCause } from "./volume";

type ClockSource = "worker" | "timeout";

let engine: TrackEngine | null = null;
let starting: Promise<TrackEngine> | null = null;
let pending: Partial<Vibe> = {};
/** Where the band gets its next Song (the Setlist), handed to the engine once it exists. */
let songSource: SongSource | null = null;

const SILENT: Partial<Vibe> = {
  keysTone: DEFAULT_KEYS,
  parts: { keys: false, bass: false, drums: false, lead: false },
  beds: { rain: 0, crackle: 0, fireplace: 0, wind: 0 },
};

function merge(a: Partial<Vibe>, b: Partial<Vibe>): Partial<Vibe> {
  return {
    ...a,
    ...b,
    parts: { ...(a.parts ?? {}), ...(b.parts ?? {}) } as Vibe["parts"],
    beds: { ...(a.beds ?? {}), ...(b.beds ?? {}) } as Vibe["beds"],
    mix: { ...(a.mix ?? {}), ...(b.mix ?? {}) } as Vibe["mix"],
  };
}

export function patchVibe(patch: Partial<Vibe>): void {
  if (engine) engine.setVibe(patch);
  else pending = merge(pending, patch);
}

/** A touch screen: a phone or tablet, whose audio gets a bigger buffer and a lighter mix. */
const touchDevice = () => typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;

/**
 * Call from a click handler. Safe to call more than once.
 *
 * A touch device's audio context is made and resumed right here, inside the
 * tap, before the music code downloads (Android doesn't always count a later
 * start as part of the tap), and with a bigger buffer so a phone's audio
 * thread keeps up. Desktop keeps Tone's own context.
 *
 * `clock: "timeout"` for a page whose CSP has no blob: (a chat app's frame),
 * where Tone's Worker clock never ticks and only the Beds would play.
 */
export function startAudio({ clock = "worker" }: { clock?: ClockSource } = {}): Promise<TrackEngine> {
  if (engine) return Promise.resolve(engine);
  if (!starting && touchDevice()) {
    try {
      const raw = new AudioContext({ latencyHint: "playback" });
      void raw.resume();
      starting = (async () => {
        const Tone = await import("tone");
        Tone.setContext(new Tone.Context({ context: raw, clockSource: clock, lookAhead: 0.25 }));
        return create(true);
      })();
    } catch {
      // No AudioContext options here: fall through to Tone's own context.
    }
  }
  starting ??= (async () => {
    if (clock !== "worker") {
      const Tone = await import("tone");
      Tone.setContext(new Tone.Context({ clockSource: clock, latencyHint: "playback" }));
    }
    return create(false);
  })();
  return starting;
}

/** Build the engine on whichever audio context Tone has now, and start it. */
async function create(lite: boolean): Promise<TrackEngine> {
  const { createTrackEngine } = await import("@/music/engine");
  const e = createTrackEngine(merge(SILENT, pending), { lite });
  pending = {};
  e.setSongSource(songSource);
  e.setVolume(loadVolume());
  await e.start();
  engine = e;
  return e;
}

/** The Setlist the band takes its next Songs from (now, or once the engine starts). */
export function setSongSource(source: SongSource | null): void {
  songSource = source;
  engine?.setSongSource(source);
}

export function getEngine(): TrackEngine | null {
  return engine;
}

// Dev-only: lets a browser console (or a test harness) inspect the engine.
if (typeof window !== "undefined" && process.env.NODE_ENV !== "production") {
  (window as unknown as { __cozyEngine?: () => TrackEngine | null }).__cozyEngine = () => engine;
}

/** The room's master volume, 0–1: applied now and remembered for next time. */
export function setMasterVolume(v: number): void {
  engine?.setVolume(v);
  saveVolume(v);
}

/** Something the listener did reaches the band: a new room ends a pause, a Patch doesn't. */
export function noteAudioCause(cause: AudioCause): void {
  if (engine?.getState().paused && resumesAfterPause(cause)) engine.resume();
}
