/**
 * The room's master volume, remembered between visits, and which clicks bring
 * the sound back after a pause. Storage is guarded: blocked storage just means
 * the default volume, never a crash.
 */

import { browserStorage, type StorageLike } from "./board/persist";

export const VOLUME_KEY = "cozytopia.volume";
export const DEFAULT_VOLUME = 0.8;

export function loadVolume(storage: StorageLike | null = browserStorage()): number {
  if (!storage) return DEFAULT_VOLUME;
  try {
    const raw = storage.getItem(VOLUME_KEY);
    if (raw === null) return DEFAULT_VOLUME;
    const v = Number(raw);
    return Number.isFinite(v) && v >= 0 && v <= 1 ? v : DEFAULT_VOLUME;
  } catch {
    return DEFAULT_VOLUME;
  }
}

export function saveVolume(v: number, storage: StorageLike | null = browserStorage()): void {
  if (!storage || !Number.isFinite(v)) return;
  try {
    storage.setItem(VOLUME_KEY, String(Math.min(1, Math.max(0, v))));
  } catch {
    // Storage full or blocked: the volume just isn't remembered.
  }
}

/**
 * What the listener did that reaches the band. A new room (a quick scene, a
 * fresh request, continuing a saved room) means "play this", so it ends a
 * pause; a Patch to the room on screen changes it quietly and leaves the
 * pause alone.
 */
export type AudioCause = "new-room" | "patch";

export const resumesAfterPause = (cause: AudioCause): boolean => cause === "new-room";
