import { describe, expect, it, vi } from "vitest";
import { createRng } from "@/music/rng";
import { planSong, replaySong, songRecord } from "@/music/sections";
import type { SetlistRoom } from "@/music/setlist";
import type { SongSheet } from "@/music/sheet";
import { getStandard } from "@/music/standards";
import { CACHE_KEY, CACHE_PER_STYLE, LIKED_KEY, addToCache, loadCache, sheetKey } from "./liked";
import { FAILED_PAUSE_MS, REFILL_AT, RESTING_PAUSE_MS, createSetlist, type SetlistDeps } from "./setlist";
import { changesMusic } from "./setlistBridge";
import { RESTING_ERROR } from "./resting";

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

const room: SetlistRoom = { mood: "minor", feel: "swing", pool: ["autumn-leaves", "misty", "solar", "blue-bossa"], centre: { bpm: 82, swing: 0.6, swingStyle: "16th", bounce: 2 } };
let made = 0;
const sheet = (over: Partial<SongSheet> = {}): SongSheet => ({
  standard: "autumn-leaves",
  hook: { degrees: [3, 2, 1, made++ % 7], durations: [1, 1, 2, 4] },
  tempo: 84,
  swingStyle: "16th",
  swing: 0.6,
  bounce: 2,
  title: `Song ${made}`,
  ...over,
});
const batch = () => Array.from({ length: 5 }, () => sheet());
const flush = () => new Promise((r) => setTimeout(r, 0));

function setup(over: Partial<SetlistDeps> = {}, seed = 1) {
  const storage = memory();
  let t = 1_000_000;
  const fetchSheets = vi.fn<SetlistDeps["fetchSheets"]>(over.fetchSheets ?? (async () => batch()));
  const deps: SetlistDeps = { storage, rng: createRng(seed), now: () => t, ...over, fetchSheets };
  return { s: createSetlist(deps), fetchSheets, storage, advance: (ms: number) => (t += ms) };
}

/** A Setlist that never rolls a Liked Song or a cache reuse (its dice always say no). */
const noDice = () => 0.99;

describe("the Setlist's refills", () => {
  it("one call writes five sheets; it asks again when two are left", async () => {
    const { s, fetchSheets } = setup({ rng: noDice });
    await s.reset(room);
    expect(fetchSheets).toHaveBeenCalledTimes(1);
    expect(s.queued()).toHaveLength(5);
    s.take();
    s.take();
    await flush();
    expect(fetchSheets).toHaveBeenCalledTimes(1);
    expect(s.queued()).toHaveLength(3);
    s.take();
    await flush();
    expect(s.queued().length).toBeLessThanOrEqual(REFILL_AT + 5);
    expect(fetchSheets).toHaveBeenCalledTimes(2);
    expect(s.queued()).toHaveLength(7);
  });

  it("clamps each sheet to the room's centre as it's queued", async () => {
    const { s } = setup({ rng: noDice, fetchSheets: async () => [sheet({ tempo: 120, bounce: 5 }), sheet({ tempo: 50, bounce: 0 })] });
    await s.reset(room);
    const a = s.take()!.sheet;
    const b = s.take()!.sheet;
    expect([a.tempo, a.bounce]).toEqual([90, 3]);
    expect([b.tempo, b.bounce]).toEqual([74, 1]);
  });

  it("only queues the room's own Standards", async () => {
    const { s } = setup({ rng: noDice, fetchSheets: async () => [sheet({ standard: "misty" }), sheet({ standard: "so-what" })] });
    await s.reset(room);
    expect(s.queued().map((x) => x.standard)).toEqual(["misty"]);
  });
});

describe("never silent", () => {
  it("an empty Setlist hands the band nothing, so it writes its own sheet", () => {
    const { s } = setup({ rng: noDice });
    expect(s.take()).toBeNull();
  });

  it("a call still on its way doesn't hold the band up", async () => {
    let answer: (x: SongSheet[]) => void = () => {};
    const { s } = setup({ rng: noDice, fetchSheets: () => new Promise((r) => (answer = r)) });
    void s.reset(room);
    expect(s.take()).toBeNull();
    answer(batch());
    await flush();
    expect(s.take()).not.toBeNull();
  });

  it("a failed call leaves it empty, and waits a minute before calling again", async () => {
    const fetchSheets = vi.fn<SetlistDeps["fetchSheets"]>(async () => {
      throw new Error("offline");
    });
    const { s, advance } = setup({ rng: noDice, fetchSheets });
    await s.reset(room);
    expect(s.take()).toBeNull();
    await flush();
    expect(fetchSheets).toHaveBeenCalledTimes(1);
    advance(FAILED_PAUSE_MS + 1);
    s.take();
    await flush();
    expect(fetchSheets).toHaveBeenCalledTimes(2);
  });

  it("Resting waits longer, and plays cached sheets of the style meanwhile", async () => {
    const fetchSheets = vi.fn<SetlistDeps["fetchSheets"]>(async () => {
      throw new Error(RESTING_ERROR);
    });
    const { s, storage, advance } = setup({ rng: noDice, fetchSheets });
    storage.setItem(CACHE_KEY, JSON.stringify({ "minor-swing": Array.from({ length: 6 }, () => sheet()) }));
    await s.reset(room);
    // Resting: the cached sheets play instead.
    expect(s.queued()).toHaveLength(5);
    advance(FAILED_PAUSE_MS + 1);
    for (let i = 0; i < 20; i++) {
      expect(s.take()).not.toBeNull();
      await flush();
    }
    expect(fetchSheets).toHaveBeenCalledTimes(1);
    advance(RESTING_PAUSE_MS);
    for (let i = 0; i < 6; i++) {
      s.take();
      await flush();
    }
    expect(fetchSheets).toHaveBeenCalledTimes(2);
  });
});

describe("the cache", () => {
  it("keeps the last 50 sheets per style", () => {
    let cache = {};
    for (let i = 0; i < 14; i++) cache = addToCache(cache, "minor-swing", batch());
    cache = addToCache(cache, "major-bossa", batch());
    const c = cache as Record<string, SongSheet[]>;
    expect(c["minor-swing"]).toHaveLength(CACHE_PER_STYLE);
    expect(c["major-bossa"]).toHaveLength(5);
  });

  it("never evicts a Liked Song's sheet", () => {
    const loved = sheet({ title: "Keep me" });
    let cache = addToCache({}, "minor-swing", [loved]);
    for (let i = 0; i < 30; i++) cache = addToCache(cache, "minor-swing", batch(), (s) => sheetKey(s) === sheetKey(loved));
    expect(cache["minor-swing"]!.map(sheetKey)).toContain(sheetKey(loved));
    expect(cache["minor-swing"]).toHaveLength(CACHE_PER_STYLE);
  });

  it("stores every generated sheet in this browser, by style", async () => {
    const { s, storage } = setup({ rng: noDice });
    await s.reset(room);
    expect(loadCache(storage)["minor-swing"]).toHaveLength(5);
  });

  it("about a third of refills reuse cached sheets instead of calling", async () => {
    let calls = 0;
    let refills = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const { s, fetchSheets, storage } = setup({}, seed);
      storage.setItem(CACHE_KEY, JSON.stringify({ "minor-swing": Array.from({ length: 20 }, () => sheet()) }));
      // No Liked Songs here, so the dice only decide reuse.
      await s.reset(room);
      refills++;
      calls += fetchSheets.mock.calls.length;
    }
    const reused = (refills - calls) / refills;
    expect(reused).toBeGreaterThan(0.25);
    expect(reused).toBeLessThan(0.42);
  });
});

describe("new rooms, Patches and sliders", () => {
  it("a reset (new room, or a Patch that changes the music) clears the Setlist and asks again", async () => {
    const { s, fetchSheets } = setup({ rng: noDice });
    await s.reset(room);
    const before = s.queued().map(sheetKey);
    await s.reset({ ...room, mood: "major", feel: "bossa", pool: ["blue-bossa", "autumn-leaves"] });
    expect(fetchSheets).toHaveBeenCalledTimes(2);
    expect(s.queued().map(sheetKey)).not.toEqual(before);
  });

  it("a reply for the room before is cached but never queued", async () => {
    let answer: (x: SongSheet[]) => void = () => {};
    const { s, storage } = setup({ rng: noDice, fetchSheets: () => new Promise((r) => (answer = r)) });
    void s.reset(room);
    s.clear();
    answer(batch());
    await flush();
    expect(s.queued()).toEqual([]);
    expect(loadCache(storage)["minor-swing"]).toHaveLength(5);
  });

  it("only Patches that change the style, mood or tempo touch the Setlist", () => {
    expect(changesMusic(["bpm"])).toBe(true);
    expect(changesMusic(["standard", "beds.rain"])).toBe(true);
    expect(changesMusic(["bounce"])).toBe(true);
    expect(changesMusic(["beds.rain", "hour", "lamps.desk", "parts.keys"])).toBe(false);
  });

  it("a slider moving the centre clamps what's queued, without a call", async () => {
    const { s, fetchSheets } = setup({ rng: noDice, fetchSheets: async () => [sheet({ tempo: 90 }), sheet({ tempo: 88 })] });
    await s.reset(room);
    s.recentre({ ...room.centre, bpm: 72 });
    expect(s.queued().map((x) => x.tempo)).toEqual([80, 80]);
    expect(s.peek()!.sheet.tempo).toBe(80);
    expect(fetchSheets).toHaveBeenCalledTimes(1);
  });

  it("shows what's up next, and plays exactly that", async () => {
    const { s } = setup({ rng: noDice });
    await s.reset(room);
    const shown = s.view.getState().upNext!;
    const played = s.take()!;
    expect(shown.title).toBe(played.sheet.title);
    expect(shown.tempo).toBe(played.sheet.tempo);
  });
});

describe("Liked Songs", () => {
  const record = (standard: string, seed: number) => {
    const sh = sheet({ standard });
    return songRecord(planSong(getStandard(standard)!, sh, seed, 0.5, 0.6));
  };

  it("are kept in this browser and survive a new room", async () => {
    const { s, storage } = setup({ rng: noDice });
    s.like(record("misty", 7));
    await s.reset({ ...room, mood: "major", feel: "ballad", pool: ["misty"] });
    expect(s.liked().map((l) => l.id)).toEqual(["misty:7"]);
    expect(JSON.parse(storage.m.get(LIKED_KEY)!)).toHaveLength(1);
    s.unlike("misty:7");
    expect(s.liked()).toEqual([]);
  });

  it("keep pins made after the Song was liked, and when it was liked", () => {
    const { s, storage } = setup({ rng: noDice });
    const r = record("misty", 7);
    s.like(r);
    const likedAt = s.liked()[0]!.likedAt;
    s.relike({ ...r, pins: { "0:3": "written" } });
    expect(s.liked()).toHaveLength(1);
    expect(s.liked()[0]).toMatchObject({ id: "misty:7", likedAt, pins: { "0:3": "written" } });
    expect(JSON.parse(storage.m.get(LIKED_KEY)!)[0].pins).toEqual({ "0:3": "written" });
    s.relike(record("solar", 2)); // not liked: nothing happens
    expect(s.liked().map((l) => l.id)).toEqual(["misty:7"]);
  });

  it("come back about once every five Songs in rooms of the same mood and feel", async () => {
    const { s } = setup({ fetchSheets: async () => batch() }, 7);
    s.like(record("autumn-leaves", 1));
    s.like(record("solar", 2));
    s.like(record("misty", 3)); // a major ballad: never in a minor swing room
    await s.reset(room);
    let likedPlays = 0;
    const n = 1000;
    for (let i = 0; i < n; i++) {
      const e = s.take();
      if (e?.liked) {
        likedPlays++;
        expect(e.liked).not.toBe("misty:3");
      }
      await flush();
    }
    expect(likedPlays / n).toBeGreaterThan(0.15);
    expect(likedPlays / n).toBeLessThan(0.25);
  });

  it("never come back in a room of another style", async () => {
    const { s } = setup({}, 3);
    s.like(record("misty", 3));
    await s.reset(room);
    for (let i = 0; i < 200; i++) {
      expect(s.take()?.liked).toBeUndefined();
      await flush();
    }
  });

  it("play back exactly: the same Sections and Substitutions", async () => {
    const { s } = setup({ rng: () => 0.01 });
    const std = getStandard("autumn-leaves")!;
    const original = planSong(std, sheet(), 99, 0.4, 0.9);
    s.like(songRecord(original));
    await s.reset(room);
    const e = s.take()!;
    expect(e.liked).toBe("autumn-leaves:99");
    const again = replaySong(std, e.pick.replay!);
    expect(again.sections).toEqual(original.sections);
    expect(again.vamps).toEqual(original.vamps);
  });
});
