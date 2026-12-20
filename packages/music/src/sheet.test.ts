import { describe, expect, it } from "vitest";
import { createRng } from "./rng";
import { randomMotif } from "./motif";
import { SONG_TEMPO, bridgeGlide, followRoom, songSheet, tempoRange, type RoomCentre } from "./sheet";

const room: RoomCentre = { bpm: 85, swing: 0.6, swingStyle: "16th", bounce: 2 };
const hook = randomMotif(createRng(1));
const sheets = (centre: RoomCentre, n = 400) =>
  Array.from({ length: n }, (_, seed) => songSheet("misty", centre, hook, createRng(seed + 1)));

describe("a Song sheet from the seed", () => {
  it("keeps the tempo within 8 bpm of the room's and inside 70–92", () => {
    for (const bpm of [70, 78, 85, 92]) {
      for (const s of sheets({ ...room, bpm })) {
        expect(Math.abs(s.tempo - bpm)).toBeLessThanOrEqual(8);
        expect(s.tempo).toBeGreaterThanOrEqual(SONG_TEMPO[0]);
        expect(s.tempo).toBeLessThanOrEqual(SONG_TEMPO[1]);
      }
    }
  });

  it("varies the tempo from Song to Song", () => {
    expect(new Set(sheets(room).map((s) => s.tempo)).size).toBeGreaterThan(8);
  });

  it("a room set outside 70–92 plays at its own tempo", () => {
    expect(tempoRange(60)).toEqual([60, 60]);
    expect(sheets({ ...room, bpm: 60 }, 20).every((s) => s.tempo === 60)).toBe(true);
  });

  it("keeps the Bounce within 1 of the room's, inside 0–5", () => {
    for (const bounce of [0, 2, 5]) {
      const got = sheets({ ...room, bounce }).map((s) => s.bounce);
      for (const b of got) {
        expect(Math.abs(b - bounce)).toBeLessThanOrEqual(1);
        expect(b).toBeGreaterThanOrEqual(0);
        expect(b).toBeLessThanOrEqual(5);
      }
      expect(new Set(got).size).toBeGreaterThan(1);
    }
  });

  it("swings mostly 16th, about one Song in four 8th", () => {
    const eighth = sheets(room, 2000).filter((s) => s.swingStyle === "8th").length / 2000;
    expect(eighth).toBeGreaterThan(0.18);
    expect(eighth).toBeLessThan(0.32);
  });

  it("swings around the room's amount", () => {
    for (const s of sheets(room)) expect(Math.abs(s.swing - room.swing)).toBeLessThanOrEqual(0.02 + 1e-9);
  });

  it("carries the Hook it was given and the Standard", () => {
    const s = songSheet("misty", room, hook, createRng(3));
    expect(s.hook).toBe(hook);
    expect(s.standard).toBe("misty");
  });

  it("is the same Song from the same seed", () => {
    expect(songSheet("misty", room, hook, createRng(42))).toEqual(songSheet("misty", room, hook, createRng(42)));
  });
});

describe("the room's centre moving", () => {
  it("moves the playing Song with it, keeping its place relative to the centre", () => {
    const s = { ...songSheet("misty", room, hook, createRng(5)), tempo: 88, bounce: 3 };
    const moved = followRoom(s, room, { ...room, bpm: 80, bounce: 1 });
    expect(moved.tempo).toBe(83);
    expect(moved.bounce).toBe(2);
  });

  it("clamps into the new ranges, and takes a new swing style as asked", () => {
    const s = { ...songSheet("misty", room, hook, createRng(5)), tempo: 92, swingStyle: "16th" as const };
    const moved = followRoom(s, room, { ...room, bpm: 92, swingStyle: "8th" });
    expect(moved.tempo).toBe(92);
    expect(moved.swingStyle).toBe("8th");
  });

  it("leaves the Song alone when nothing moved", () => {
    const s = songSheet("misty", room, hook, createRng(6));
    expect(followRoom(s, room, { ...room })).toEqual(s);
  });
});

describe("the Segue", () => {
  it("glides to the next Song's tempo over the bridge bar", () => {
    const next = songSheet("misty", { ...room, bpm: 76 }, hook, createRng(9));
    const glide = bridgeGlide(84, next);
    expect(glide.to).toBe(next.tempo);
    expect(glide.seconds).toBeCloseTo((4 * 60) / 84);
  });
});
