import { describe, expect, it, vi } from "vitest";
import { createRng } from "@cozytopia/music/rng";
import { planSong, replaySong, songRecord } from "@cozytopia/music/sections";
import type { SetlistRoom } from "@cozytopia/music/setlist";
import type { SongSheet } from "@cozytopia/music/sheet";
import { getStandard } from "@cozytopia/music/standards";
import { CACHE_KEY, CACHE_PER_STYLE, LIKED_KEY, MAX_LIKED, addToCache, loadCache, sheetKey } from "./liked";
import { FAILED_PAUSE_MS, REFILL_AT, RESTING_PAUSE_MS, createSetlist, type SetlistDeps } from "./setlist";
import { changesMusic } from "./setlistBridge";
import { RESTING_ERROR } from "./resting";

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

const room: SetlistRoom = {
  mood: "minor",
  feel: "swing",
  pool: ["autumn-leaves", "misty", "solar", "blue-bossa"],
  centre: { bpm: 82, swing: 0.6, swingStyle: "16th", bounce: 2 },
};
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
    s.recentre({ ...room, centre: { ...room.centre, bpm: 72 } });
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

describe("review fixes", () => {
  const record = (standard: string, seed: number) => songRecord(planSong(getStandard(standard)!, sheet({ standard }), seed, 0.5, 0.6));

  it("cleared (back to the lobby), it never refills for the room it left", async () => {
    const { s, fetchSheets } = setup({ rng: noDice });
    await s.reset(room);
    s.clear();
    expect(s.take()).toBeNull();
    await flush();
    expect(fetchSheets).toHaveBeenCalledTimes(1);
    expect(s.queued()).toEqual([]);
  });

  it("a centre moved out and back gives each sheet back its own tempo", async () => {
    const { s } = setup({ rng: noDice, fetchSheets: async () => [sheet({ tempo: 78 }), sheet({ tempo: 84 }), sheet({ tempo: 88 })] });
    await s.reset(room);
    s.recentre({ ...room, centre: { ...room.centre, bpm: 60 } });
    s.recentre(room);
    expect(s.queued().map((x) => x.tempo)).toEqual([78, 84, 88]);
    expect(s.peek()!.sheet.tempo).toBe(78);
  });

  it("a recentre takes the room's new pool, so refills offer its Standards", async () => {
    const asked: SetlistRoom[] = [];
    const { s } = setup({ rng: noDice, fetchSheets: async (r) => (asked.push(r), batch()) });
    await s.reset(room);
    s.recentre({ ...room, pool: ["autumn-leaves", "solar"], centre: { ...room.centre, bpm: 76 } });
    for (let i = 0; i < 3; i++) s.take();
    await flush();
    expect(asked).toHaveLength(2);
    expect(asked[1]!.pool).toEqual(["autumn-leaves", "solar"]);
    expect(asked[1]!.centre.bpm).toBe(76);
  });

  it("the newest like is always kept: past the most, the oldest-liked goes", () => {
    const { s, advance } = setup({ rng: noDice });
    for (let i = 0; i < MAX_LIKED + 1; i++) s.like(record("misty", i));
    expect(s.liked()).toHaveLength(MAX_LIKED);
    expect(s.isLiked("misty", MAX_LIKED)).toBe(true);
    expect(s.isLiked("misty", 0)).toBe(false);
    // With time passing too.
    advance(1000);
    s.like(record("solar", 1));
    expect(s.isLiked("solar", 1)).toBe(true);
    expect(s.isLiked("misty", 1)).toBe(false);
  });

  it("unliking the Song up next decides again, so Up next never goes blank with sheets queued", async () => {
    const { s } = setup({ rng: () => 0.01 });
    s.like(record("autumn-leaves", 5));
    await s.reset(room);
    expect(s.peek()!.liked).toBe("autumn-leaves:5");
    s.unlike("autumn-leaves:5");
    expect(s.view.getState().upNext).not.toBeNull();
    expect(s.view.getState().upNext!.liked).toBe(false);
  });

  it("another tab's likes and un-likes aren't lost when this one writes", () => {
    const { s, storage } = setup({ rng: noDice });
    const other = createSetlist({ storage, rng: noDice, now: () => 1, fetchSheets: async () => [] });
    s.like(record("misty", 1));
    other.like(record("misty", 2));
    s.like(record("misty", 3));
    expect(JSON.parse(storage.m.get(LIKED_KEY)!).map((l: { seed: number }) => l.seed)).toEqual([1, 2, 3]);
    other.unlike("misty:1");
    s.like(record("misty", 4));
    expect(JSON.parse(storage.m.get(LIKED_KEY)!).map((l: { seed: number }) => l.seed)).toEqual([2, 3, 4]);
    expect(s.liked().map((l) => l.seed)).toEqual([2, 3, 4]);
  });

  it("hears another tab change Liked Songs or the cache", async () => {
    const { s, storage } = setup({ rng: noDice });
    const other = createSetlist({ storage, rng: noDice, now: () => 1, fetchSheets: async () => [] });
    other.like(record("misty", 9));
    s.storageChanged(LIKED_KEY);
    expect(s.isLiked("misty", 9)).toBe(true);
    expect(s.view.getState().liked.map((l) => l.id)).toEqual(["misty:9"]);
    // The cache, re-read before it's written: the other tab's sheets survive.
    storage.setItem(CACHE_KEY, JSON.stringify({ "minor-swing": [sheet({ title: "From the other tab" })] }));
    await s.reset(room);
    expect(loadCache(storage)["minor-swing"]!.map((x) => x.title)).toContain("From the other tab");
  });

  it("a sheet given back goes to the front of the queue, as it was", async () => {
    const { s } = setup({ rng: noDice, fetchSheets: async () => [sheet({ tempo: 120 }), sheet(), sheet()] });
    await s.reset(room);
    const before = s.queued().map(sheetKey);
    const e = s.take()!;
    s.giveBack(e.pick);
    expect(s.queued().map(sheetKey)).toEqual(before);
    expect(s.peek()!.sheet).toEqual(e.sheet);
    // Kept unclamped: a new centre still clamps it from its own tempo.
    expect(e.sheet.tempo).toBe(90);
    s.recentre({ ...room, centre: { ...room.centre, bpm: 90 } });
    expect(s.queued()[0]!.tempo).toBe(92);
  });

  it("a Liked Song given back isn't skipped next turn", async () => {
    const { s } = setup({ rng: () => 0.01 });
    s.like(record("autumn-leaves", 5));
    await s.reset(room);
    const e = s.take()!;
    expect(e.liked).toBe("autumn-leaves:5");
    s.giveBack(e.pick);
    expect(s.peek()!.liked).toBe("autumn-leaves:5");
  });
});
