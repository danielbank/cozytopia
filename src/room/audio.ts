/**
 * Bridge from the generated program to the Track engine.
 *
 * Components send Vibe patches (`patchVibe`). The engine itself is created
 * only by a user gesture (`startAudio`), since browsers block audio until
 * then. Patches that arrive before that are merged and applied on creation.
 * Everything starts silent: Instruments and Beds join as their statements
 * arrive, and the engine brings parts in on the next bar line.
 */

import type { TrackEngine, Vibe } from "@/music/engine";
import { loadVolume, resumesAfterPause, saveVolume, type AudioCause } from "./volume";

let engine: TrackEngine | null = null;
let starting: Promise<TrackEngine> | null = null;
let pending: Partial<Vibe> = {};

const SILENT: Partial<Vibe> = {
  keysTone: "pad",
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

/** Call from a click handler. Safe to call more than once. */
export function startAudio(): Promise<TrackEngine> {
  if (engine) return Promise.resolve(engine);
  starting ??= (async () => {
    const { createTrackEngine } = await import("@/music/engine");
    const e = createTrackEngine(merge(SILENT, pending));
    pending = {};
    e.setVolume(loadVolume());
    await e.start();
    engine = e;
    return e;
  })();
  return starting;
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
