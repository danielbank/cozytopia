import { describe, expect, it } from "vitest";
import { darknessAt, lampTint, roomDarkAt, steamLook, viewGradeAt } from "./ambience";

const range = (from: number, to: number, step = 0.25) => Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => from + i * step);
const nonDecreasing = (xs: number[]) => xs.every((x, i) => i === 0 || x >= xs[i - 1]! - 1e-9);
const nonIncreasing = (xs: number[]) => xs.every((x, i) => i === 0 || x <= xs[i - 1]! + 1e-9);

describe("night grading: a pure function of the hour", () => {
  it("is bright through the middle of the day: no room darkness, no grade on the view", () => {
    for (const h of range(8, 16.5)) {
      expect(darknessAt(h)).toBe(0);
      expect(roomDarkAt(h)).toBe(0);
      expect(viewGradeAt(h).multA).toBe(0);
      expect(viewGradeAt(h).topA).toBe(0);
    }
  });

  it("darkens steadily into night, room and view together", () => {
    const evening = range(15, 23.75);
    expect(nonDecreasing(evening.map(darknessAt))).toBe(true);
    expect(nonDecreasing(evening.map(roomDarkAt))).toBe(true);
    expect(nonDecreasing(evening.map((h) => viewGradeAt(h).multA))).toBe(true);
  });

  it("lightens steadily into the morning", () => {
    const morning = range(3, 10);
    expect(nonIncreasing(morning.map(darknessAt))).toBe(true);
    expect(nonIncreasing(morning.map(roomDarkAt))).toBe(true);
  });

  it("is fully night at 21 and 2, and partly dark at dusk", () => {
    expect(darknessAt(21)).toBe(1);
    expect(darknessAt(2)).toBe(1);
    expect(roomDarkAt(2)).toBeGreaterThan(0.4);
    expect(viewGradeAt(2).multA).toBeGreaterThan(0.5);
    expect(darknessAt(19)).toBeGreaterThan(0.3);
    expect(darknessAt(19)).toBeLessThan(0.7);
    expect(darknessAt(18)).toBeLessThan(darknessAt(19));
  });

  it("wraps hours and ignores junk", () => {
    expect(darknessAt(26)).toBe(darknessAt(2));
    expect(darknessAt(-3)).toBe(darknessAt(21));
    expect(darknessAt(Number.NaN)).toBe(0);
    expect(viewGradeAt(Number.NaN).multA).toBe(0);
  });

  it("warms the view at golden hour (more red than blue in its multiply)", () => {
    const g = viewGradeAt(18);
    expect(g.multA).toBeGreaterThan(0);
    expect(g.mult[0]).toBeGreaterThan(g.mult[2]);
  });
});

describe("steam in the room's light", () => {
  it("is fainter and slower as the room warms toward midday", () => {
    const night = steamLook(0.8, 0), noon = steamLook(0.8, 1);
    expect(night.alpha).toBeCloseTo(0.8);
    expect(noon.alpha).toBeLessThan(night.alpha);
    expect(noon.speed).toBeLessThan(night.speed);
  });

  it("is nothing at level 0 and ignores junk", () => {
    expect(steamLook(0, 0).alpha).toBe(0);
    expect(steamLook(Number.NaN, 0).alpha).toBe(0);
  });

  it("takes the lit lamps' colour, weighted by level", () => {
    expect(lampTint([]).amount).toBe(0);
    const t = lampTint([{ rgb: [255, 200, 100], level: 0.6 }, { rgb: [100, 150, 255], level: 0.2 }]);
    expect(t.amount).toBeCloseTo(0.8);
    expect(t.rgb[0]).toBeCloseTo((255 * 0.6 + 100 * 0.2) / 0.8);
  });
});
