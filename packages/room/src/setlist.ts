/**
 * The Setlist: the Song sheets coming up on the Radio.
 *
 * The room model writes them five at a time; when two are left, the Setlist
 * asks again (or, about one refill in three, reuses sheets this browser has
 * cached for the room's style). Each sheet is kept as written and clamped to
 * the room's centre as it comes up, so a centre moved out and back gives it
 * its own tempo again. About one Song in
 * five is a Liked Song of the room's mood and feel, played again exactly.
 *
 * The band never waits on it: when the Setlist has nothing (Resting,
 * offline, a failed call, or a call still on its way), the band writes its
 * own sheet from the seed. A new room, or a Patch that changes the music,
 * clears it and asks again; the playing Song plays on.
 *
 * Liked Songs and the cache are shared by every tab: each write re-reads
 * storage first and changes only what it means to, and another tab's writes
 * are heard (`storageChanged`).
 *
 * `createSetlist` is the whole behaviour with its edges passed in (the call,
 * storage, dice and clock), so it's unit-tested; the page's one Setlist is
 * wired up in ./setlistBridge.
 */

import { createStore } from "zustand/vanilla";
import type { SongPick } from "@cozytopia/music/engine";
import type { SongRecord } from "@cozytopia/music/sections";
import { SHEETS_PER_CALL, clampSheet, type SetlistRoom, type StyleKey } from "@cozytopia/music/setlist";
import type { SongSheet } from "@cozytopia/music/sheet";
import { getStandard } from "@cozytopia/music/standards";
import type { StorageLike } from "./board/persist";
import {
  CACHE_KEY,
  LIKED_KEY,
  addToCache,
  likedFrom,
  loadLiked,
  mergeLiked,
  saveCache,
  saveLiked,
  sheetKey,
  songId,
  storedCache,
  storedLiked,
  type LikedSong,
  type SheetCache,
} from "./liked";
import { isResting } from "./resting";

/** Ask for more when this many sheets are left. */
export const REFILL_AT = 2;
/** About this share of refills reuse cached sheets instead of calling. */
const REUSE_SHARE = 1 / 3;
/** About one Song in this many is a Liked Song (when the room has any of its style). */
const LIKED_EVERY = 5;
/** After Resting, and after a failed call, wait this long before calling again. */
export const RESTING_PAUSE_MS = 5 * 60_000;
export const FAILED_PAUSE_MS = 60_000;

/** The Song coming up, as the Radio shows it and the band plays it. */
export interface SetlistEntry {
  pick: SongPick;
  sheet: SongSheet;
  /** Set for a Liked Song. */
  liked?: string;
}

export interface SetlistView {
  upNext: { title: string; standard: string; tempo: number; liked: boolean } | null;
  /** Sheets queued (not counting Liked Songs). */
  queued: number;
  liked: LikedSong[];
}

export interface SetlistDeps {
  /** The room model's batch call. Throws on failure (Resting reads as such, see room/resting). */
  fetchSheets(room: SetlistRoom, signal: AbortSignal): Promise<SongSheet[]>;
  storage: StorageLike | null;
  rng: () => number;
  now: () => number;
}

const titleOf = (s: SongSheet) => s.title ?? getStandard(s.standard)?.title ?? s.standard;

export function createSetlist(deps: SetlistDeps) {
  let room: SetlistRoom | null = null;
  let queue: SongSheet[] = [];
  /** The next entry, once decided (so "up next" is what plays). */
  let next: SetlistEntry | null = null;
  let liked: LikedSong[] = loadLiked(deps.storage);
  let cache: SheetCache | null = null;
  /** Whether the last write reached storage: while it didn't, this page's copy is the one to build on. */
  let likedSaved = true;
  let cacheSaved = true;
  /** A queued sheet as it came up (clamped) → the sheet as written, so one given back is kept as written. */
  const written = new WeakMap<SongSheet, SongSheet>();
  let call: AbortController | null = null;
  /** Bumped whenever the Setlist is cleared, so a reply for an old room isn't queued. */
  let generation = 0;
  let pausedUntil = 0;
  /** The last Liked Song played, so the same one doesn't come straight back. */
  let lastLiked: string | null = null;

  const view = createStore<SetlistView>(() => ({ upNext: null, queued: 0, liked }));
  const styleNow = (): StyleKey | null => (room ? `${room.mood}-${room.feel}` : null);
  const cached = () => (cache ??= storedCache(deps.storage) ?? {});
  const likedKeys = () => new Set(liked.map((l) => sheetKey(l.sheet)));

  /** Liked Songs as they stand in storage (another tab may have changed them), changed by `edit`, and kept. */
  function writeLiked(edit: (list: LikedSong[]) => LikedSong[]) {
    const base = (likedSaved && storedLiked(deps.storage)) || liked;
    liked = edit(base);
    likedSaved = saveLiked(liked, deps.storage);
  }

  const clamped = (sheet: SongSheet) => {
    if (!room) return sheet;
    const s = clampSheet(sheet, room.centre);
    written.set(s, sheet);
    return s;
  };
  const fromQueue = (sheet: SongSheet): SetlistEntry => {
    const s = clamped(sheet);
    return { pick: { sheet: s }, sheet: s };
  };
  const fromLiked = (l: LikedSong): SetlistEntry => ({ pick: { replay: l }, sheet: l.sheet, liked: l.id });

  function decide(): SetlistEntry | null {
    const style = styleNow();
    const mine = style ? liked.filter((l) => l.style === style && l.id !== lastLiked) : [];
    if (mine.length > 0 && deps.rng() < 1 / LIKED_EVERY) return fromLiked(mine[Math.floor(deps.rng() * mine.length)]!);
    return queue[0] ? fromQueue(queue[0]) : null;
  }

  function publish() {
    const e = next;
    view.setState({
      upNext: e
        ? {
            title: titleOf(e.sheet),
            standard: getStandard(e.sheet.standard)?.title ?? e.sheet.standard,
            tempo: Math.round(e.sheet.tempo),
            liked: !!e.liked,
          }
        : null,
      queued: queue.length,
      liked,
    });
  }

  /** The next entry: decided once, then the same until it's taken (or the Setlist changes). */
  function peek(): SetlistEntry | null {
    // A queue that was empty may have filled since: a decided "nothing" isn't kept.
    next ??= decide();
    return next;
  }

  function queueSheets(sheets: readonly SongSheet[]) {
    const have = new Set(queue.map(sheetKey));
    queue = [...queue, ...sheets.filter((s) => !have.has(sheetKey(s)))];
    if (!next) next = decide();
    publish();
  }

  /** Up to five cached sheets of the room's style, not already queued, in a seeded shuffle. */
  function fromCache(): SongSheet[] {
    const style = styleNow();
    if (!style || !room) return [];
    const queuedKeys = new Set(queue.map(sheetKey));
    const pool = new Set(room.pool);
    const list = (cached()[style] ?? []).filter((s) => !queuedKeys.has(sheetKey(s)) && pool.has(s.standard));
    const out: SongSheet[] = [];
    const left = [...list];
    while (out.length < SHEETS_PER_CALL && left.length) out.push(left.splice(Math.floor(deps.rng() * left.length), 1)[0]!);
    return out;
  }

  /** Fill the Setlist: from the cache about a third of the time (when it has enough), else one call. */
  async function refill(): Promise<void> {
    if (!room || call) return;
    const style = styleNow()!;
    const reuse = fromCache();
    if (reuse.length >= SHEETS_PER_CALL && deps.rng() < REUSE_SHARE) {
      queueSheets(reuse);
      return;
    }
    if (deps.now() < pausedUntil) {
      // Resting or just failed: cached sheets, if any, rather than nothing.
      if (reuse.length) queueSheets(reuse);
      return;
    }
    const mine = generation;
    const asked = room;
    const ctrl = new AbortController();
    call = ctrl;
    try {
      const pool = new Set(asked.pool);
      const sheets = (await deps.fetchSheets(asked, ctrl.signal)).filter((s) => pool.has(s.standard)).slice(0, SHEETS_PER_CALL);
      const keep = likedKeys();
      // Re-read first: another tab may have cached sheets since.
      const base = (cacheSaved && storedCache(deps.storage)) || cached();
      cache = addToCache(base, style, sheets, (s) => keep.has(sheetKey(s)));
      cacheSaved = saveCache(cache, deps.storage);
      if (mine === generation) queueSheets(sheets);
    } catch (e) {
      if (ctrl.signal.aborted) return;
      pausedUntil = deps.now() + (isResting((e as Error)?.message) ? RESTING_PAUSE_MS : FAILED_PAUSE_MS);
      // Never silent: cached sheets if there are any; otherwise the band writes its own.
      if (mine === generation) {
        const again = fromCache();
        if (again.length) queueSheets(again);
      }
    } finally {
      if (call === ctrl) call = null;
    }
  }

  return {
    view,
    /** The room's style and centre changed by a new room or a music Patch: start over and ask again. */
    reset(r: SetlistRoom): Promise<void> {
      generation++;
      call?.abort();
      call = null;
      room = r;
      queue = [];
      next = null;
      publish();
      return refill();
    },
    /**
     * Empty it now, and forget the room: nothing is asked for (and the band
     * writes its own sheets) until it's reset with the new room.
     */
    clear() {
      generation++;
      call?.abort();
      call = null;
      room = null;
      queue = [];
      next = null;
      publish();
    },
    /**
     * The room's centre moved (a slider), in the same style: queued sheets come
     * up clamped to the new centre, and refills offer the Standards that suit
     * its tempo. No call.
     */
    recentre(r: SetlistRoom) {
      if (!room) return;
      room = { ...r, mood: room.mood, feel: room.feel };
      if (next && !next.liked && queue[0]) next = fromQueue(queue[0]);
      publish();
    },
    peek(): SetlistEntry | null {
      const e = peek();
      publish();
      return e;
    },
    /** The band needs its next Song: the entry up next (or null), and a refill when two are left. */
    take(): SetlistEntry | null {
      const e = peek();
      next = null;
      if (e?.liked) lastLiked = e.liked;
      else if (e) queue = queue.slice(1);
      if (e) next = decide();
      publish();
      if (room && queue.length <= REFILL_AT) void refill();
      return e;
    },
    /**
     * The band took `pick` but couldn't play it: it comes up next again. A
     * sheet goes back to the front of the queue, as written; a Liked Song
     * isn't held back as the one just played.
     */
    giveBack(pick: SongPick) {
      if (pick.replay) {
        const id = songId(pick.replay.sheet.standard, pick.replay.seed);
        if (lastLiked === id) lastLiked = null;
        const l = liked.find((x) => x.id === id);
        if (l && room) next = fromLiked(l);
      } else if (room) {
        const sheet = written.get(pick.sheet) ?? pick.sheet;
        const key = sheetKey(sheet);
        queue = [sheet, ...queue.filter((s) => sheetKey(s) !== key)];
        next = fromQueue(sheet);
      }
      publish();
    },
    /** Another tab changed storage (`key`, or null for all of it): Liked Songs and the cache are read again. */
    storageChanged(key: string | null) {
      if (key === null || key === CACHE_KEY) cache = null;
      if (key !== null && key !== LIKED_KEY) return;
      const stored = storedLiked(deps.storage);
      if (!stored) return;
      liked = stored;
      likedSaved = true;
      if (next?.liked && !liked.some((l) => l.id === next!.liked)) next = decide();
      publish();
    },
    refill,
    // --- Liked Songs ---
    liked: () => liked,
    isLiked: (standard: string, seed: number) => liked.some((l) => l.id === songId(standard, seed)),
    like(r: SongRecord) {
      const l = likedFrom(r, deps.now());
      if (!l) return;
      writeLiked((list) => (list.some((x) => x.id === l.id) ? list : mergeLiked(list, [l])));
      publish();
    },
    /** A Liked Song that's playing changed (a pin): keep its new record, and when it was liked. */
    relike(r: SongRecord) {
      const id = songId(r.sheet.standard, r.seed);
      const was = liked.find((x) => x.id === id);
      const l = was && likedFrom(r, was.likedAt);
      if (!l) return;
      writeLiked((list) => list.map((x) => (x.id === id ? l : x)));
      publish();
    },
    unlike(id: string) {
      writeLiked((list) => list.filter((l) => l.id !== id));
      // Up next was this Song: decide again, so it never goes blank with sheets queued.
      if (next?.liked === id) next = decide();
      publish();
    },
    /** Liked Songs from a Snapshot join this browser's. */
    addLiked(list: readonly LikedSong[]) {
      writeLiked((mine) => mergeLiked(mine, list));
      publish();
    },
    /** For tests and the Radio: the queued sheets as they'd come up (clamped to the room's centre). */
    queued: () => queue.map((s) => (room ? clampSheet(s, room.centre) : s)),
  };
}
