/**
 * The put-away pile: notes a new System took off the wall without folding them
 * in (see `planning/putAway`). Kept in this browser, off the Board, until the
 * student brings them back from the Weekly reset. Never shown as a sticky.
 */

import type { StoreApi } from "zustand/vanilla";
import { createStore } from "zustand/vanilla";
import { MAX_BYTES, MAX_STICKIES, byteLength, freeSpot, sanitizeSticky, type BoardSticky } from "./model";
import { browserStorage, type StorageLike } from "./persist";
import { placementAvoid } from "./delivery";
import { boardStore, type BoardState } from "./store";

const KEY = "cozytopia.putaway.v1";
/** The newest notes win; a pile this deep is never looked through. */
const MAX_NOTES = 30;

export const putAwayStore = createStore<{ notes: BoardSticky[] }>(() => ({ notes: [] }));

export function serializePutAway(notes: readonly BoardSticky[]): string {
  return JSON.stringify({ v: 1, notes });
}

/** A stored pile, sanitized; null when there's nothing readable. */
export function parsePutAway(json: string | null): BoardSticky[] | null {
  if (!json) return null;
  try {
    const raw = (JSON.parse(json) as { notes?: unknown } | null)?.notes;
    if (!Array.isArray(raw)) return null;
    return raw.flatMap((r) => {
      const s = sanitizeSticky(r);
      return s && s.kind === "study" ? [s] : [];
    });
  } catch {
    return null;
  }
}

/** Put notes on the pile (newest first; one copy of each). */
export function putAway(notes: readonly BoardSticky[]): void {
  if (!notes.length) return;
  const ids = new Set(notes.map((s) => s.id));
  const kept = notes.map((s) => {
    const out = { ...s };
    delete out.temporary;
    return out;
  });
  putAwayStore.setState((p) => ({ notes: [...kept, ...p.notes.filter((s) => !ids.has(s.id))].slice(0, MAX_NOTES) }));
}

/** Take notes off the pile without placing them (a System's Undo puts them back itself). */
export function takeOff(ids: readonly string[]): void {
  const gone = new Set(ids);
  putAwayStore.setState((p) => ({ notes: p.notes.filter((s) => !gone.has(s.id)) }));
}

/**
 * Every put-away note back on the wall, each in a free spot, as far as the
 * Board has room; the rest stay put away. Returns how many came back.
 */
export function bringBack(board: StoreApi<BoardState> = boardStore, size = { w: window.innerWidth, h: window.innerHeight }): number {
  const avoid = placementAvoid(size);
  const back: BoardSticky[] = [];
  for (const note of putAwayStore.getState().notes) {
    const on = board.getState().stickies;
    if (on.length >= MAX_STICKIES) break;
    if (on.some((s) => s.id === note.id)) {
      back.push(note);
      continue;
    }
    const spot = freeSpot(on, size.w, size.h, { avoid });
    board.setState({ stickies: [...on, { ...note, x: spot.x, y: spot.y }] });
    back.push(note);
  }
  takeOff(back.map((s) => s.id));
  return back.length;
}

let syncing = false;

/** Load the pile once, save every change, and follow other tabs. Idempotent. */
export function startPutAwaySync(storage: StorageLike | null = browserStorage()): void {
  if (syncing || !storage) return;
  syncing = true;
  let loaded: BoardSticky[] | null = null;
  try {
    loaded = parsePutAway(storage.getItem(KEY));
  } catch {}
  if (loaded) putAwayStore.setState({ notes: loaded });
  let echo = false;
  putAwayStore.subscribe((p, prev) => {
    if (p.notes === prev.notes) return;
    if (echo) {
      echo = false;
      return;
    }
    const json = serializePutAway(p.notes);
    if (byteLength(json) > MAX_BYTES) return;
    try {
      storage.setItem(KEY, json);
    } catch {}
  });
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY) return;
    const list = parsePutAway(e.newValue);
    if (!list) return;
    echo = true;
    putAwayStore.setState({ notes: list });
  });
}
