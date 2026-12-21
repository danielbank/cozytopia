/**
 * Recently deleted: every sticky that leaves the wall, however it went (a
 * Delete, a new plan, a link's Board, a model's `Remove`, a scene's sweep),
 * kept in this browser until it's restored or deleted for good. It watches the
 * Board rather than each way of deleting, so no path can lose a sticky.
 *
 * Not kept: the Vibe sticky (it can't leave), untouched scene samples
 * (temporary), blank notes, and notes put on the put-away pile (they have
 * their own way back). A sticky that comes back by any route (Undo, restore,
 * another tab) leaves the trash.
 */

import { createStore } from "zustand/vanilla";
import { MAX_BYTES, MAX_STICKIES, byteLength, freeSpot, sanitizeSticky, stickyHeadline, type BoardSticky } from "./model";
import { browserStorage, type StorageLike } from "./persist";
import { placementAvoid } from "./delivery";
import { putAwayStore } from "./putAway";
import { boardStore, jamInTheWay } from "./store";

const KEY = "cozytopia.trash.v1";
/** How long a deleted sticky waits before it goes for good. */
export const TRASH_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface Trashed {
  sticky: BoardSticky;
  /** When it left the wall (ms). */
  at: number;
  /** Left together with others in one move (a new plan, a link's setup): shown and restored as one row. */
  group?: { id: string; label: string };
}

export const trashStore = createStore<{ items: Trashed[] }>(() => ({ items: [] }));

/** Whether a sticky leaving the wall is worth keeping. */
const keepable = (s: BoardSticky) => s.kind !== "vibe" && !s.temporary && (s.kind !== "study" || s.text.trim() !== "");

/**
 * The trash after the Board went from `prev` to `next`: what left (and wasn't
 * put away) goes in, newest first; what came back comes out. Pure.
 */
export function trashAfter(
  items: readonly Trashed[],
  prev: readonly BoardSticky[],
  next: readonly BoardSticky[],
  putAway: ReadonlySet<string>,
  now: number,
  group?: Trashed["group"],
): Trashed[] {
  const on = new Set(next.map((s) => s.id));
  const gone = prev.filter((s) => !on.has(s.id) && keepable(s) && !putAway.has(s.id));
  const goneIds = new Set(gone.map((s) => s.id));
  const kept = items.filter((t) => !on.has(t.sticky.id) && !goneIds.has(t.sticky.id));
  if (!gone.length && kept.length === items.length) return items as Trashed[];
  return fitTrash([...gone.map((sticky) => ({ sticky, at: now, ...(group ? { group } : {}) })), ...kept], now);
}

/**
 * What the trash keeps (newest first in, newest first out): everything from the
 * last TRASH_DAYS days, and when that's more than browser storage holds, the
 * oldest go first. Pure; returns `items` itself when nothing goes.
 */
export function fitTrash(items: readonly Trashed[], now: number, maxBytes = MAX_BYTES): Trashed[] {
  let out = items.filter((t) => now - t.at < TRASH_DAYS * DAY_MS);
  while (out.length && byteLength(serializeTrash(out)) > maxBytes) out = out.slice(0, -1);
  return out.length === items.length ? (items as Trashed[]) : out;
}

/** Let what's past its days go (the trash is otherwise only looked at when the Board changes). Returns the time it used. */
export function pruneTrash(now = Date.now()): number {
  const items = trashStore.getState().items;
  const next = fitTrash(items, now);
  if (next !== items) trashStore.setState({ items: next });
  return now;
}

export function serializeTrash(items: readonly Trashed[]): string {
  return JSON.stringify({ v: 1, items });
}

/** A stored trash, sanitized; null when there's nothing readable. */
export function parseTrash(json: string | null): Trashed[] | null {
  if (!json) return null;
  try {
    const raw = (JSON.parse(json) as { items?: unknown } | null)?.items;
    if (!Array.isArray(raw)) return null;
    return raw.flatMap((r) => {
      const t = r as { sticky?: unknown; at?: unknown } | null;
      const s = sanitizeSticky(t?.sticky);
      const at = typeof t?.at === "number" && Number.isFinite(t.at) ? t.at : 0;
      const g = (r as { group?: { id?: unknown; label?: unknown } }).group;
      const group =
        g && typeof g.id === "string" && typeof g.label === "string"
          ? { group: { id: g.id.slice(0, 80), label: g.label.slice(0, 120) } }
          : {};
      return s && s.kind !== "vibe" ? [{ sticky: s, at, ...group }] : [];
    });
  } catch {
    return null;
  }
}

/** The removal made inside `fn` (one Board change) is one move: its stickies share a trash row called `label`. */
let pending: Trashed["group"] | null = null;
export function asOneMove<T>(label: string, fn: () => T): T {
  pending = { id: `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, label };
  try {
    return fn();
  } finally {
    pending = null;
  }
}

/**
 * Put trashed stickies back on the wall, each in a free spot, as far as the
 * Board has room. Returns the ids that came back (fewer when the Board is full).
 */
export function restoreTrashed(ids: readonly string[], size = { w: window.innerWidth, h: window.innerHeight }): string[] {
  const back: string[] = [];
  for (const id of ids) {
    const t = trashStore.getState().items.find((x) => x.sticky.id === id);
    if (!t) continue;
    const on = boardStore.getState().stickies;
    if (on.some((s) => s.id === id)) {
      back.push(id);
      continue;
    }
    if (on.length >= MAX_STICKIES) {
      boardStore.getState().notify(`The board is full (${MAX_STICKIES} stickies). Delete one to bring more back.`);
      break;
    }
    // It stays in Recently deleted for later.
    if (jamInTheWay(t.sticky, on, boardStore.getState().notify)) continue;
    const spot = freeSpot(on, size.w, size.h, { avoid: placementAvoid(size) });
    // Coming back is the watcher's cue to take it out of the trash.
    boardStore.setState({ stickies: [...on, { ...t.sticky, x: spot.x, y: spot.y }] });
    back.push(id);
  }
  forgetTrashed(back);
  return back;
}

/** Undo a Delete forever: the items go back where they were in the list. */
export function unforget(items: readonly { item: Trashed; index: number }[]): void {
  trashStore.setState((t) => {
    const out = [...t.items];
    for (const { item, index } of [...items].sort((a, b) => a.index - b.index)) {
      if (!out.some((x) => x.sticky.id === item.sticky.id)) out.splice(Math.min(index, out.length), 0, item);
    }
    return { items: out };
  });
}

/** Delete for good. */
export function forgetTrashed(ids: readonly string[]): void {
  const gone = new Set(ids);
  trashStore.setState((t) => ({ items: t.items.filter((x) => !gone.has(x.sticky.id)) }));
}

export function emptyTrash(): void {
  trashStore.setState({ items: [] });
}

let watching = false;

/**
 * Load the trash, watch the Board, save every change, and follow other tabs.
 * Start it after the Board has loaded, so the load itself isn't a deletion. Idempotent.
 */
export function startTrash(storage: StorageLike | null = browserStorage()): void {
  if (watching) return;
  watching = true;
  try {
    const loaded = parseTrash(storage?.getItem(KEY) ?? null);
    if (loaded) trashStore.setState({ items: fitTrash(loaded, Date.now()) });
  } catch {}
  boardStore.subscribe((b, prev) => {
    if (b.stickies === prev.stickies) return;
    const items = trashStore.getState().items;
    const putAway = new Set(putAwayStore.getState().notes.map((s) => s.id));
    const next = trashAfter(items, prev.stickies, b.stickies, putAway, Date.now(), pending ?? undefined);
    if (next !== items) trashStore.setState({ items: next });
  });
  if (!storage) return;
  let echo = false;
  trashStore.subscribe((t, prev) => {
    if (t.items === prev.items) return;
    if (echo) {
      echo = false;
      return;
    }
    // Already fits: every change goes through fitTrash.
    const json = serializeTrash(t.items);
    try {
      storage.setItem(KEY, json);
    } catch {}
  });
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY) return;
    const list = parseTrash(e.newValue);
    if (!list) return;
    echo = true;
    trashStore.setState({ items: list });
  });
}

// --- The Recently deleted sheet's rows ---

/** "just now", "5 min ago", "2 h ago", "3 d ago". */
export function ago(at: number, now: number): string {
  const min = Math.floor((now - at) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  return h < 24 ? `${h} h ago` : `${Math.floor(h / 24)} d ago`;
}

/** A row: one sticky, or every sticky one move took off the wall. */
export interface Row {
  key: string;
  title: string;
  /** A second line that tells same-named rows apart. */
  preview: string;
  items: Trashed[];
  at: number;
}

/** The sticky's words past its heading: the line that tells two "Today"s apart. */
function preview(s: BoardSticky): string {
  const head = stickyHeadline(s);
  const lines = s.text
    .split("\n")
    .map((l) =>
      l
        .replace(/^\s*#+\s*/, "")
        .replace(/^\s*([-*+]|\d+[.)])\s+(\[[ xX]\]\s*)?/, "")
        .replace(/[*_`|]/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean);
  return lines.find((l) => !head.startsWith(l.slice(0, 20))) ?? "";
}

/** Group the trash into rows, keeping its order (newest first). Pure. */
export function trashRows(items: readonly Trashed[]): Row[] {
  const rows: Row[] = [];
  const byGroup = new Map<string, Row>();
  for (const t of items) {
    if (t.group) {
      const row = byGroup.get(t.group.id);
      if (row) {
        row.items.push(t);
        continue;
      }
      const made: Row = { key: t.group.id, title: t.group.label, preview: "", items: [t], at: t.at };
      byGroup.set(t.group.id, made);
      rows.push(made);
    } else {
      rows.push({ key: t.sticky.id, title: stickyHeadline(t.sticky), preview: preview(t.sticky), items: [t], at: t.at });
    }
  }
  for (const r of byGroup.values()) {
    // A lone sticky from a move reads as itself, with the move beneath; several read as the move, naming what's in it.
    if (r.items.length === 1) {
      r.preview = r.title;
      r.title = stickyHeadline(r.items[0]!.sticky);
    } else r.preview = `${r.items.length} stickies: ${r.items.map((t) => stickyHeadline(t.sticky)).join(", ")}`;
  }
  return rows;
}
