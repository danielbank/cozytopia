import { describe, expect, it } from "vitest";
import { createRng } from "./rng";
import { STANDARDS, getStandard } from "./standards";
import { createRotation, moodWeight, weightedPick } from "./rotation";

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

describe("brighter by default", () => {
  it("weights major Standards twice as often as minor ones, unless the room is moody", () => {
    const major = STANDARDS.find((s) => s.mood === "major")!;
    const minor = STANDARDS.find((s) => s.mood === "minor")!;
    expect(moodWeight(major, false)).toBe(2 * moodWeight(minor, false));
    expect(moodWeight(minor, true)).toBe(2 * moodWeight(major, true));
  });

  it("picks in proportion to the weights", () => {
    const xs = ["major", "minor"] as const;
    let majors = 0;
    const n = 3000;
    for (let k = 0; k < n; k++) if (weightedPick(xs, (x) => (x === "major" ? 2 : 1), (k + 0.5) / n) === "major") majors++;
    expect(majors / n).toBeCloseTo(2 / 3, 2);
  });

  it("a room on a major Standard plays major Standards twice as often, minor ones still now and then", () => {
    let major = 0;
    const n = 600;
    const fresh = createRotation(std("all-the-things"), 80, createRng(1))
      .pool()
      .filter((s) => s.id !== "all-the-things");
    const M = fresh.filter((s) => s.mood === "major").length;
    const m = fresh.length - M;
    expect(m).toBeGreaterThan(0);
    for (let seed = 1; seed <= n; seed++)
      if (std(createRotation(std("all-the-things"), 80, createRng(seed)).next("all-the-things")).mood === "major") major++;
    expect(major / n).toBeCloseTo((2 * M) / (2 * M + m), 1);
  });

  it("a moody room (a minor Standard) keeps to minor Standards", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const r = createRotation(std("autumn-leaves"), 80, createRng(seed));
      let current = "autumn-leaves";
      for (let i = 0; i < 5; i++) {
        current = r.next(current);
        expect(std(current).mood, current).toBe("minor");
      }
    }
  });
});
