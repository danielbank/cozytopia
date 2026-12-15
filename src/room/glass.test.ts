import { describe, expect, it } from "vitest";
import { glassColumns, glassMapFromAlpha, glassOverlap } from "./glass";

describe("glass map", () => {
  it("finds the glass's horizontal centre", () => {
    const g = glassMapFromAlpha((x) => (x >= 160 && x < 520 ? 1 : 0), 1000, 500);
    expect(g.focusX).toBeCloseTo(0.34, 1);
  });

  it("puts the centre in the middle when there is no glass", () => {
    expect(glassMapFromAlpha(() => 0, 100, 100).focusX).toBe(0.5);
  });

  it("sums the glass by column", () => {
    const g = glassMapFromAlpha((x, y) => (x < 50 && y < 50 ? 1 : 0), 100, 100, 2);
    expect([...glassColumns(g)]).toEqual([0.5, 0]);
  });

  it("measures overlap through the frame the Still was drawn in", () => {
    const g = glassMapFromAlpha((x) => (x < 50 ? 1 : 0), 100, 100, 4);
    const rect = { x: 0, y: 0, w: 50, h: 100 }; // the left half of the screen
    expect(glassOverlap(g, rect, 100, 100, { x: 0, y: 0, w: 100, h: 100 })).toBeCloseTo(5000);
    expect(glassOverlap(g, rect, 100, 100, { x: -50, y: 0, w: 100, h: 100 })).toBe(0);
  });
});
