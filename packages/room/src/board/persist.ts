/**
 * Board persistence in localStorage. Every access is guarded: private mode or
 * blocked storage means "no persistence", never a crash. A save over budget is
 * rejected and the last good copy stays in storage.
 */

import { MAX_BYTES, STORAGE_KEY, byteLength, parseBoard, serializeBoard, type BoardSticky } from "./model";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export function browserStorage(): StorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** The stored Board, sanitized, or null when there's nothing usable. */
export function loadBoard(storage: StorageLike | null = browserStorage()): BoardSticky[] | null {
  if (!storage) return null;
  try {
    return parseBoard(storage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

export type SaveResult = { ok: true; bytes: number } | { ok: false; reason: "too-big" | "unavailable"; bytes: number };

export function saveBoard(list: readonly BoardSticky[], storage: StorageLike | null = browserStorage()): SaveResult {
  const json = serializeBoard(list);
  const bytes = byteLength(json);
  if (bytes > MAX_BYTES) return { ok: false, reason: "too-big", bytes };
  if (!storage) return { ok: false, reason: "unavailable", bytes };
  try {
    storage.setItem(STORAGE_KEY, json);
    return { ok: true, bytes };
  } catch {
    return { ok: false, reason: "unavailable", bytes };
  }
}
