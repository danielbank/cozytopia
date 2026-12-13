import { describe, expect, it } from "vitest";
import { createRng } from "./rng";
import { getStandard } from "./standards";
import { createRotation, songChoruses } from "./rotation";

const std = (id: string) => getStandard(id)!;

describe("the radio's rotation", () => {
  it("after a ballad, stays on ballads and slow swing", () => {
    const r = createRotation(std("misty"), 60, createRng(1));
    let current = "misty";
    for (let i = 0; i < 12; i++) {
      current = r.next(current);
      const s = std(current);
      expect(["ballad", "swing"], current).toContain(s.feel);
      // Slow: its comfortable tempo reaches down near 60.
      expect(s.tempo[0], current).toBeLessThanOrEqual(68);
    }
  });

  it("after a bossa nova, plays bossa novas", () => {
    const r = createRotation(std("blue-bossa"), 84, createRng(2));
    let current = "blue-bossa";
    for (let i = 0; i < 6; i++) {
      current = r.next(current);
      expect(std(current).feel, current).toBe("bossa");
    }
  });

  it("never repeats a song until the whole list has played", () => {
    const r = createRotation(std("autumn-leaves"), 76, createRng(3));
    const pool = r.pool().map((s) => s.id);
    expect(pool.length).toBeGreaterThanOrEqual(3);
    let current = "autumn-leaves";
    const heard: string[] = [];
    for (let i = 0; i < pool.length - 1; i++) {
      current = r.next(current);
      heard.push(current);
    }
    expect(new Set(heard).size).toBe(heard.length);
    expect(heard).not.toContain("autumn-leaves");
    // Then it starts over, never playing the same song twice in a row.
    const after = r.next(current);
    expect(after).not.toBe(current);
  });
});

describe("song length", () => {
  it("plays enough choruses to fill two to four minutes, at least one", () => {
    for (const id of ["f-blues", "all-the-things", "blue-in-green", "maiden-voyage"]) {
      for (const bpm of [56, 74, 100]) {
        for (const seed of [1, 2, 3]) {
          const s = std(id);
          const n = songChoruses(s, bpm, createRng(seed));
          const seconds = (n * s.bars.length * 4 * 60) / bpm;
          expect(n, `${id} ${bpm}`).toBeGreaterThanOrEqual(1);
          expect(seconds, `${id} ${bpm}`).toBeGreaterThanOrEqual(100);
          expect(seconds, `${id} ${bpm}`).toBeLessThanOrEqual(260);
        }
      }
    }
  });
});
