/**
 * Bridge from the generated program to the Track engine.
 *
 * Components send Vibe patches (`patchVibe`). The engine itself is created
 * only by a user gesture (`startAudio`), since browsers block audio until
 * then. Patches that arrive before that are merged and applied on creation.
 * Everything starts silent: Instruments and Beds join as their statements
 * arrive, and the engine brings parts in on the next bar line.
 */

import type { SongSource, TrackEngine, Vibe } from "@cozytopia/music/engine";
import { DEFAULT_KEYS } from "@cozytopia/music/instruments";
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
 * Call from a click handler. Safe to call more than once, and again after a
 * failed start.
 *
 * When the page needs its own audio context (a touch device, or a clock other
 * than Tone's Worker), it is made and resumed right here, inside the tap,
 * before the music code downloads: browsers (Android, Safari) don't always
 * count a later start as part of the tap. A touch device's gets a bigger
 * buffer so a phone's audio thread keeps up. Otherwise Tone's own context.
 *
 * `clock: "timeout"` for a page whose CSP has no blob: (a chat app's frame),
 * where Tone's Worker clock never ticks and only the Beds would play.
 */
const LATENCY_KEY = "cozytopia.dev.latencyHint";

/**
 * Dev switch, for trying a Jam on a real Android phone: `?latency=balanced`
 * (kept in this browser until `?latency=playback`) asks a touch device for
 * Chrome's low-latency path instead of its power-saving one. Takes effect on
 * the next start of the audio (a reload).
 */
function touchLatencyHint(): AudioContextLatencyCategory {
  try {
    const asked = new URLSearchParams(window.location.search).get("latency");
    if (asked === "balanced") localStorage.setItem(LATENCY_KEY, asked);
    else if (asked === "playback") localStorage.removeItem(LATENCY_KEY);
    return localStorage.getItem(LATENCY_KEY) === "balanced" ? "balanced" : "playback";
  } catch {
    return "playback";
  }
}

/** The context the last start made in its tap, closed by closeAudio even if that start failed. */
let lastRaw: AudioContext | null = null;

export function startAudio({ clock = "worker" }: { clock?: ClockSource } = {}): Promise<TrackEngine> {
  if (engine) return Promise.resolve(engine);
  if (starting) return starting;
  const touch = touchDevice();
  let raw: AudioContext | null = null;
  if (touch || clock !== "worker") {
    try {
      raw = new AudioContext({ latencyHint: touch ? touchLatencyHint() : "playback" });
      lastRaw = raw;
      void raw.resume();
    } catch {
      // No AudioContext options here: fall through to Tone's own context.
    }
  }
  const p = (async () => {
    if (raw || clock !== "worker") {
      const Tone = await import("tone");
      // Replaces (and closes) the context Tone made when it loaded.
      Tone.setContext(
        new Tone.Context({
          ...(raw ? { context: raw } : { latencyHint: "playback" as const }),
          clockSource: clock,
          ...(touch && raw ? { lookAhead: 0.25 } : {}),
        }),
        true,
      );
    }
    return create(touch && raw !== null);
  })();
  starting = p;
  // A failed start doesn't stick: the next tap tries again.
  p.catch(() => {
    if (starting === p) starting = null;
  });
  return p;
}

/** Build the engine on whichever audio context Tone has now, and start it. */
async function create(lite: boolean): Promise<TrackEngine> {
  const { createTrackEngine } = await import("@cozytopia/music/engine");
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

/**
 * For good (an Embedded Room replaced by a newer copy): stop the band and
 * close the audio context, so nothing keeps running silently. Nothing here
 * if the band never started.
 */
export async function closeAudio(): Promise<void> {
  const e = engine ?? (await starting?.catch(() => null)) ?? null;
  if (!e) {
    // A start that failed can still have made its context in the tap.
    await lastRaw?.close().catch(() => {});
    lastRaw = null;
    return;
  }
  e.stop();
  engine = null;
  starting = null;
  const Tone = await import("tone");
  await (Tone.getContext().rawContext as AudioContext).close?.().catch(() => {});
  if (lastRaw?.state !== "closed") await lastRaw?.close().catch(() => {});
  lastRaw = null;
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
