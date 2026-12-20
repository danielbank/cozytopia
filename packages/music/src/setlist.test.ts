import { describe, expect, it } from "vitest";
import {
  MAX_POOL,
  SETLIST_SYSTEM,
  SHEETS_PER_CALL,
  clampSheet,
  cleanTitle,
  readSetlistRoom,
  readSheet,
  readSheets,
  roomPool,
  setlistPrompt,
  styleOf,
} from "./setlist";
import { swingRatio } from "./expression";
import { createRotation } from "./rotation";
import { STANDARDS, getStandard } from "./standards";
import type { RoomCentre } from "./sheet";

const hook = { degrees: [5, 6, 5, 3, null, 1], durations: [1, 1, 2, 2, 1, 3] };
const good = { title: "Rain on the Kettle", standard: "autumn-leaves", hook, tempo: 84, swingStyle: "16th", swing: 0.5, bounce: 2 };
const centre: RoomCentre = { bpm: 82, swing: 0.6, swingStyle: "16th", bounce: 2 };

describe("reading a Song sheet the model wrote", () => {
  it("keeps a good sheet, with the swing amount as the band's ratio", () => {
    const s = readSheet(good, undefined, { from: "model" })!;
    expect(s).toMatchObject({ standard: "autumn-leaves", tempo: 84, swingStyle: "16th", bounce: 2, title: "Rain on the Kettle" });
    expect(s.hook.degrees).toEqual(hook.degrees);
    expect(s.swing).toBeCloseTo(swingRatio(0.5));
  });

  it("drops a sheet with an unknown Standard, or one outside the room's pool", () => {
    expect(readSheet({ ...good, standard: "never-heard-of-it" })).toBeNull();
    expect(readSheet(good, ["misty"])).toBeNull();
    expect(readSheet(good, ["autumn-leaves"])).not.toBeNull();
  });

  it("drops a sheet whose Hook can't be played", () => {
    expect(readSheet({ ...good, hook: null })).toBeNull();
    expect(readSheet({ ...good, hook: { degrees: [null, null], durations: [1, 1] } })).toBeNull();
    expect(readSheet({ ...good, hook: { degrees: ["la", 3], durations: [1, 1] } })).toBeNull();
    expect(readSheet({ ...good, hook: { degrees: [1, 3], durations: [0, -1] } })).toBeNull();
    expect(readSheet({ ...good, hook: "1 3 5" })).toBeNull();
  });

  it("drops a sheet with no tempo, and clamps the rest", () => {
    expect(readSheet({ ...good, tempo: "fast" })).toBeNull();
    const s = readSheet({ ...good, tempo: 400, bounce: 9.6, swing: 7, swingStyle: "32nd", title: 42 }, undefined, { from: "model" })!;
    expect(s.tempo).toBe(140);
    expect(s.bounce).toBe(5);
    expect(s.swing).toBeCloseTo(2 / 3);
    expect(s.swingStyle).toBe("16th");
    expect(s.title).toBeUndefined();
  });

  it("keeps a title to one short plain line", () => {
    expect(cleanTitle('  "Lamp\nlight <b>Waltz</b>"  ')).toBe("Lamp light b Waltz /b");
    expect(cleanTitle("x".repeat(200))!.length).toBeLessThanOrEqual(48);
    expect(cleanTitle("   ")).toBeUndefined();
  });

  it("reads five sheets out of a fenced reply, dropping bad ones", () => {
    const sheets = Array.from({ length: 8 }, (_, i) => ({ ...good, tempo: 78 + i, title: `Song ${i}` }));
    sheets[1] = { ...good, standard: "nope" };
    const reply = "Here you go:\n```json\n" + JSON.stringify({ sheets }) + "\n```";
    const got = readSheets(reply);
    expect(got).toHaveLength(SHEETS_PER_CALL);
    expect(got.map((s) => s.title)).toEqual(["Song 0", "Song 2", "Song 3", "Song 4", "Song 5"]);
    expect(readSheets("sorry, I can't")).toEqual([]);
    expect(readSheets([good])).toHaveLength(1);
  });

  it("reads a stored sheet's swing as the ratio it keeps", () => {
    expect(readSheet({ ...good, swing: 0.6 })!.swing).toBe(0.6);
    expect(readSheet({ ...good, swing: 0.6 }, undefined, { from: "model" })!.swing).toBeCloseTo(swingRatio(0.6));
  });
});

describe("clamping a sheet to the room's centre", () => {
  it("keeps the tempo within 8 bpm and inside 70–92", () => {
    const s = readSheet(good)!;
    expect(clampSheet({ ...s, tempo: 120 }, centre).tempo).toBe(90);
    expect(clampSheet({ ...s, tempo: 60 }, centre).tempo).toBe(74);
    expect(clampSheet({ ...s, tempo: 60 }, { ...centre, bpm: 72 }).tempo).toBe(70);
    expect(clampSheet({ ...s, tempo: 99 }, { ...centre, bpm: 90 }).tempo).toBe(92);
  });

  it("plays a room set outside 70–92 at its own tempo", () => {
    expect(clampSheet({ ...readSheet(good)!, tempo: 80 }, { ...centre, bpm: 60 }).tempo).toBe(60);
  });

  it("keeps the Bounce within 1 and the swing a touch either side", () => {
    const s = readSheet(good)!;
    expect(clampSheet({ ...s, bounce: 5 }, centre).bounce).toBe(3);
    expect(clampSheet({ ...s, bounce: 0 }, centre).bounce).toBe(1);
    expect(clampSheet({ ...s, swing: 0.67 }, centre).swing).toBeCloseTo(0.62);
  });
});

describe("the batch request", () => {
  const raw = {
    mood: "minor",
    feel: "swing",
    pool: ["autumn-leaves", "nope", "autumn-leaves"],
    centre: { bpm: 84, swing: 0.6, swingStyle: "8th", bounce: 3 },
    words: "a  rainy\nloft",
    hour: 21.5,
  };

  it("reads the room the page sent, keeping only known Standards", () => {
    expect(readSetlistRoom(raw)).toEqual({
      mood: "minor",
      feel: "swing",
      pool: ["autumn-leaves"],
      centre: { bpm: 84, swing: 0.6, swingStyle: "8th", bounce: 3 },
      words: "a rainy loft",
      hour: 21.5,
    });
    expect(readSetlistRoom({ ...raw, pool: ["nope"] })).toBeNull();
    expect(readSetlistRoom({ ...raw, mood: "angry" })).toBeNull();
    expect(readSetlistRoom("room")).toBeNull();
  });

  it("is small: the room's style, centre and Standards", () => {
    const room = readSetlistRoom({ ...raw, pool: ["autumn-leaves", "misty", "blue-bossa"] })!;
    const prompt = setlistPrompt(room);
    expect(prompt).toContain("Mood minor, feel swing.");
    expect(prompt).toContain("84 bpm");
    expect(prompt).toContain("autumn-leaves (Autumn Leaves)");
    expect(prompt).toContain("Room: a rainy loft");
    expect(prompt.length + SETLIST_SYSTEM.length).toBeLessThan(2000);
  });

  it("keys the style by mood and feel", () => {
    expect(styleOf(getStandard("autumn-leaves")!)).toBe("minor-swing");
  });
});

describe("the Standards a room offers the model", () => {
  it("always include the room's own Standard, first, whatever the tempo, and survive the server's reading", () => {
    for (const s of STANDARDS) {
      for (let bpm = 56; bpm <= 100; bpm++) {
        const pool = roomPool(s, bpm);
        expect(pool[0]).toBe(s.id);
        expect(pool.length).toBeLessThanOrEqual(MAX_POOL);
        const read = readSetlistRoom({ mood: s.mood, feel: s.feel, pool, centre: { bpm } })!;
        expect(read.pool).toContain(s.id);
      }
    }
  });

  it("are drawn from the rotation's pool, all of it when it fits", () => {
    for (const s of STANDARDS) {
      const rotation = createRotation(s, 80, () => 0)
        .pool()
        .map((x) => x.id);
      const pool = roomPool(s, 80);
      expect(rotation).toEqual(expect.arrayContaining(pool));
      if (rotation.length <= MAX_POOL) expect(new Set(pool)).toEqual(new Set(rotation));
    }
  });
});
