/**
 * Liked Songs and the sheet cache, as this browser keeps them.
 *
 * A Liked Song is a Song's record (its sheet, seed, the Focus and Colour
 * it was planned at, and any bars pinned), so it plays again exactly. Liked Songs survive new
 * rooms and travel in Snapshots; past the most kept (200), the oldest-liked
 * goes.
 *
 * The cache keeps every sheet the room model wrote, the last 50 per style
 * (mood and feel), so some refills can reuse them instead of calling.
 *
 * Storage is guarded: blocked or full storage just means nothing is kept.
 * Anything read back (from storage or a Snapshot) is validated again.
 */

import { readPins, type SongRecord } from "@/music/sections";
import { readSheet, styleOf, type StyleKey } from "@/music/setlist";
import type { SongSheet } from "@/music/sheet";
import { getStandard } from "@/music/standards";
import { browserStorage, type StorageLike } from "./board/persist";

export const LIKED_KEY = "cozytopia.liked.v1";
export const CACHE_KEY = "cozytopia.setlist.v1";
/** Sheets kept per style. */
export const CACHE_PER_STYLE = 50;
/** The most Liked Songs kept (and read from a Snapshot). */
export const MAX_LIKED = 200;

export interface LikedSong extends SongRecord {
  /** The Song's name: its Standard and seed. */
  id: string;
  style: StyleKey;
  likedAt: number;
}

export const songId = (standard: string, seed: number) => `${standard}:${seed}`;

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const unit = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : null);

/** A Liked Song from a record, styled by its Standard. Null if the Standard isn't known. */
export function likedFrom(r: SongRecord, likedAt: number): LikedSong | null {
  const s = getStandard(r.sheet.standard);
  if (!s) return null;
  return { ...r, id: songId(s.id, r.seed), style: styleOf(s), likedAt };
}

/** One Liked Song read back from storage or a Snapshot, or null if it can't be played. */
export function readLikedSong(raw: unknown): LikedSong | null {
  if (!isRecord(raw)) return null;
  const sheet = readSheet(raw.sheet);
  const seed = raw.seed;
  const focus = unit(raw.focus);
  const colour = unit(raw.colour);
  if (!sheet || typeof seed !== "number" || !Number.isInteger(seed) || seed < 0 || seed > 0x7fffffff || focus === null || colour === null) return null;
  const recolour = raw.recolour === undefined ? undefined : unit(raw.recolour);
  if (recolour === null) return null;
  const likedAt = typeof raw.likedAt === "number" && Number.isFinite(raw.likedAt) ? raw.likedAt : 0;
  // Pins are extra: unreadable ones are dropped, never the Song.
  const pins = readPins(raw.pins);
  return likedFrom({ sheet, seed, focus, colour, ...(recolour === undefined ? {} : { recolour }), ...(pins ? { pins } : {}) }, likedAt);
}

/** A list of Liked Songs read back: unreadable ones dropped, one of each Song, at most MAX_LIKED. */
export function readLikedList(raw: unknown): LikedSong[] {
  if (!Array.isArray(raw)) return [];
  const out = new Map<string, LikedSong>();
  for (const x of raw.slice(0, MAX_LIKED * 2)) {
    const l = readLikedSong(x);
    if (l && !out.has(l.id)) out.set(l.id, l);
  }
  return [...out.values()].slice(0, MAX_LIKED);
}

/**
 * Two lists of Liked Songs as one: each Song once, the earlier like kept.
 * Past MAX_LIKED the oldest-liked go (of two liked at once, the one listed
 * first), so a Song just liked is always kept.
 */
export function mergeLiked(a: readonly LikedSong[], b: readonly LikedSong[]): LikedSong[] {
  const out = new Map(a.map((l) => [l.id, l]));
  for (const l of b) if (!out.has(l.id)) out.set(l.id, l);
  const all = [...out.values()];
  if (all.length <= MAX_LIKED) return all;
  const newest = all.map((l, i) => ({ l, i })).sort((x, y) => y.l.likedAt - x.l.likedAt || y.i - x.i);
  const keep = new Set(newest.slice(0, MAX_LIKED).map((x) => x.l));
  return all.filter((l) => keep.has(l));
}

/** A Liked Song as a Snapshot carries it: only what replays it. */
export const likedForSnapshot = (l: LikedSong) => ({
  sheet: l.sheet,
  seed: l.seed,
  focus: l.focus,
  colour: l.colour,
  ...(l.recolour === undefined ? {} : { recolour: l.recolour }),
  ...(l.pins && Object.keys(l.pins).length ? { pins: l.pins } : {}),
  likedAt: l.likedAt,
});

export function loadLiked(storage: StorageLike | null = browserStorage()): LikedSong[] {
  return storedLiked(storage) ?? [];
}

/** The Liked Songs in storage, or null when there's no storage or it can't be read. */
export function storedLiked(storage: StorageLike | null = browserStorage()): LikedSong[] | null {
  if (!storage) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(LIKED_KEY);
  } catch {
    return null;
  }
  try {
    return raw ? readLikedList(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

/** Keep the list; false when storage is full or blocked (the likes then last as long as the page). */
export function saveLiked(list: readonly LikedSong[], storage: StorageLike | null = browserStorage()): boolean {
  try {
    if (!storage) return false;
    storage.setItem(LIKED_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

// --- The sheet cache ------------------------------------------------------------

export type SheetCache = Partial<Record<StyleKey, SongSheet[]>>;

/** What makes two sheets the same Song sheet. */
export const sheetKey = (s: SongSheet) => JSON.stringify([s.standard, s.hook.degrees, s.hook.durations, s.title ?? ""]);

/**
 * The cache with `sheets` added to `style` (newest last). Past 50, the oldest
 * go, except any `keep` says to (a Liked Song's sheet is never evicted).
 */
export function addToCache(cache: SheetCache, style: StyleKey, sheets: readonly SongSheet[], keep: (s: SongSheet) => boolean = () => false): SheetCache {
  const fresh = new Set(sheets.map(sheetKey));
  let list = [...(cache[style] ?? []).filter((s) => !fresh.has(sheetKey(s))), ...sheets];
  while (list.length > CACHE_PER_STYLE) {
    const i = list.findIndex((s) => !keep(s));
    if (i < 0) break;
    list = [...list.slice(0, i), ...list.slice(i + 1)];
  }
  return { ...cache, [style]: list };
}

export function loadCache(storage: StorageLike | null = browserStorage()): SheetCache {
  return storedCache(storage) ?? {};
}

/** The sheet cache in storage, or null when there's no storage or it can't be read. */
export function storedCache(storage: StorageLike | null = browserStorage()): SheetCache | null {
  if (!storage) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(CACHE_KEY);
  } catch {
    return null;
  }
  try {
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed)) return {};
    const out: SheetCache = {};
    for (const [style, list] of Object.entries(parsed)) {
      if (!/^(major|minor)-(swing|ballad|bossa|modal|blues)$/.test(style) || !Array.isArray(list)) continue;
      const sheets = list.map((s) => readSheet(s)).filter((s): s is SongSheet => s !== null);
      out[style as StyleKey] = sheets.slice(-CACHE_PER_STYLE * 2);
    }
    return out;
  } catch {
    return {};
  }
}

/** Keep the cache; false when storage is full or blocked (it then lasts as long as the page). */
export function saveCache(cache: SheetCache, storage: StorageLike | null = browserStorage()): boolean {
  try {
    if (!storage) return false;
    storage.setItem(CACHE_KEY, JSON.stringify(cache));
    return true;
  } catch {
    return false;
  }
}
