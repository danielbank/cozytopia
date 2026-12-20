import { describe, expect, it } from "vitest";
import { PEEL_SPAN, area, clipPath, flapPart, foldAt, keptPart, peelAmount } from "./peel";

const W = 400;
const H = 460;

describe("peelAmount: which sticky is peeling, and how far", () => {
  it("peels each sticky over the first part of its page of scroll, in order", () => {
    expect(peelAmount(0, 0, 4)).toBe(0);
    expect(peelAmount(0.4, 0, 4)).toBeCloseTo(0.4 / PEEL_SPAN);
    expect(peelAmount(PEEL_SPAN, 0, 4)).toBe(1);
    expect(peelAmount(1.2, 1, 4)).toBeCloseTo(0.2 / PEEL_SPAN);
    expect(peelAmount(1.2, 2, 4)).toBe(0);
  });

  it("leaves the next sticky fully uncovered for the rest of the page, so a nudge back doesn't unpeel", () => {
    expect(peelAmount(2.89, 2, 4)).toBe(1);
    expect(peelAmount(1.85, 0, 4)).toBe(1);
  });

  it("never peels the last sticky, however far you scroll", () => {
    expect(peelAmount(10, 3, 4)).toBe(0);
  });
});

describe("the corner curl", () => {
  it("keeps the whole sheet before the peel starts", () => {
    const c = foldAt(0, W, H);
    expect(area(keptPart(W, H, c))).toBeCloseTo(W * H);
    expect(flapPart(W, H, c)).toEqual([]);
  });

  it("folds it all away at the end", () => {
    const c = foldAt(1, W, H);
    expect(keptPart(W, H, c).length < 3 || area(keptPart(W, H, c)) < 1e-6).toBe(true);
  });

  it("the kept part and the flap always add up to the sheet (paper is conserved)", () => {
    for (const t of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const c = foldAt(t, W, H);
      expect(area(keptPart(W, H, c)) + area(flapPart(W, H, c)), `t=${t}`).toBeCloseTo(W * H, 3);
    }
  });

  it("starts at the bottom-right corner: a small fold cuts a small corner triangle", () => {
    const c = foldAt(0.05, W, H);
    const flap = flapPart(W, H, c);
    expect(flap).toHaveLength(3);
    const d = W + H - c;
    expect(area(flap)).toBeCloseTo((d * d) / 2);
    // The corner (W, H) folds back to (c - H, c - W), up and to the left of the fold line.
    expect(flap.some(([x, y]) => Math.abs(x - (c - H)) < 1e-6 && Math.abs(y - (c - W)) < 1e-6)).toBe(true);
    for (const [x, y] of flap) expect(x + y).toBeLessThanOrEqual(c + 1e-6);
  });

  it("writes CSS polygons, and an empty shape clips everything", () => {
    expect(
      clipPath(
        [
          [0, 0],
          [10, 0],
          [0, 10],
        ],
        5,
        5,
      ),
    ).toBe("polygon(5.0px 5.0px, 15.0px 5.0px, 5.0px 15.0px)");
    expect(clipPath([])).toBe("polygon(0 0, 0 0, 0 0)");
  });
});
