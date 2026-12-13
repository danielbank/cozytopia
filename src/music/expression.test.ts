import { describe, expect, it } from "vitest";
import { COOKING } from "./theory";
import { EXPRESSION_DEFAULTS, buildDepth, busLevelDb, byFocus, calmness, drumFill, intensityAt, laidBackMs, roomReturnDb, swingRatio, wobbleDepths, WOW } from "./expression";

describe("the intensity arc through a song", () => {
  it("starts soft, builds to a peak, and settles before the ending", () => {
    const level = 0.5;
    const start = intensityAt(level, 0, false);
    const peak = intensityAt(level, 0.65, false);
    const end = intensityAt(level, 0.99, false);
    expect(start).toBeLessThan(level);
    expect(peak).toBeGreaterThan(level);
    expect(end).toBeLessThan(peak);
    expect(end).toBeLessThan(level + 0.05);
  });

  it("at the default setting never reaches cooking, even at the peak", () => {
    for (let p = 0; p <= 1; p += 0.01) expect(intensityAt(EXPRESSION_DEFAULTS.intensity, p, false)).toBeLessThan(COOKING);
  });

  it("'steady' holds it flat at the setting", () => {
    for (const p of [0, 0.3, 0.65, 1]) expect(intensityAt(0.7, p, true)).toBe(0.7);
  });

  it("stays between hushed and cooking", () => {
    expect(intensityAt(0, 0, false)).toBe(0);
    expect(intensityAt(1, 0.65, false)).toBe(1);
  });

  it("makes the band quieter when hushed and louder when cooking", () => {
    expect(busLevelDb(0)).toBeLessThan(-3);
    expect(busLevelDb(0.5)).toBeCloseTo(0, 1);
    expect(busLevelDb(1)).toBeGreaterThan(1);
    expect(busLevelDb(1)).toBeLessThanOrEqual(3);
  });
});

describe("feel", () => {
  it("goes from near-straight eighths to a lazy triplet swing", () => {
    expect(swingRatio(0)).toBeCloseTo(0.54, 5);
    expect(swingRatio(1)).toBeCloseTo(0.67, 2);
  });

  it("laid back puts the players behind the drums, the lead furthest", () => {
    expect(laidBackMs("drums", 1)).toBe(0);
    expect(laidBackMs("keys", 0)).toBe(0);
    expect(laidBackMs("keys", 1)).toBeGreaterThan(10);
    expect(laidBackMs("lead", 1)).toBeGreaterThan(laidBackMs("keys", 1));
    expect(laidBackMs("lead", 1)).toBeLessThanOrEqual(60);
  });
});

describe("room sound", () => {
  it("goes from nearly dry to roomy, with today's room in the middle", () => {
    expect(roomReturnDb(0)).toBeLessThanOrEqual(-20);
    expect(roomReturnDb(0.5)).toBeCloseTo(-6, 0);
    expect(roomReturnDb(1)).toBeGreaterThan(-6);
    expect(roomReturnDb(1)).toBeLessThanOrEqual(0);
  });

  it("tape wobble: none at zero, more on the keys than the whole mix", () => {
    expect(wobbleDepths(0).mix).toBe(0);
    // The default wobble is today's keys wobble and leaves the mix alone.
    expect(wobbleDepths(EXPRESSION_DEFAULTS.wobble).mix).toBe(0);
    expect(wobbleDepths(EXPRESSION_DEFAULTS.wobble).keys).toBeCloseTo(0.12, 2);
    const w = wobbleDepths(1);
    expect(w.keys).toBeGreaterThan(w.mix);
    expect(w.mix).toBeGreaterThan(0);
    expect(w.mix).toBeLessThan(0.3);
  });

  it("tape flutter: none at zero, faint at the default, growing with the wobble", () => {
    expect(wobbleDepths(0).flutter).toBe(0);
    const d = wobbleDepths(EXPRESSION_DEFAULTS.wobble).flutter;
    expect(d).toBeGreaterThan(0);
    // Under ~0.1% pitch deviation at 7.3 Hz: depth × 2.5 ms swing × 2π × rate.
    expect(d * 0.0025 * 2 * Math.PI * WOW.flutter).toBeLessThan(0.001);
    expect(wobbleDepths(1).flutter).toBeGreaterThan(d);
  });

  it("the wows' rates drift on cycles that don't line up", () => {
    const ratio = WOW.mix.drift / WOW.keys.drift;
    // No small whole-number ratio (like 3:2) between the two drifts.
    for (let a = 1; a <= 8; a++) for (let b = 1; b <= 8; b++) expect(Math.abs(ratio - a / b)).toBeGreaterThan(0.01);
  });
});

describe("the Focus dial", () => {
  const at = { lively: 4, today: 3, focused: 2, deep: 1 };
  it("hits each named point, and draws straight lines between them", () => {
    expect(byFocus(0, at)).toBe(4);
    expect(byFocus(0.2, at)).toBe(3);
    expect(byFocus(0.7, at)).toBe(2);
    expect(byFocus(1, at)).toBe(1);
    expect(byFocus(0.45, at)).toBeCloseTo(2.5);
    expect(byFocus(-3, at)).toBe(4);
    expect(byFocus(9, at)).toBe(1);
  });

  it("calmness is 0 at today's band or livelier, and grows towards deep focus", () => {
    expect(calmness(0)).toBe(0);
    expect(calmness(0.2)).toBe(0);
    expect(calmness(0.7)).toBeGreaterThan(0.5);
    expect(calmness(1)).toBe(1);
  });
});

describe("drum fills", () => {
  /** Fills per 32-bar Chorus, averaged over many rolls. */
  const perChorus = (focus: number) => {
    let n = 0;
    const rolls = 200;
    for (let k = 0; k < rolls; k++) for (let b = 0; b < 32; b++) if (drumFill(b, b === 31, focus, (k + 0.5) / rolls)) n++;
    return n / rolls;
  };

  it("always fills the Chorus's last bar, even at deep focus", () => {
    expect(drumFill(31, true, 1, 0.999)).toBe(true);
  });

  it("never fills the middle of a phrase", () => {
    for (const b of [0, 1, 2, 4, 5, 6, 8]) expect(drumFill(b, false, 0, 0)).toBe(false);
  });

  it("plays today's ~6 fills a Chorus at 0.2, and one or two at the default", () => {
    expect(perChorus(0.2)).toBeCloseTo(6, 0);
    expect(perChorus(EXPRESSION_DEFAULTS.focus)).toBeCloseTo(1.75, 1);
    expect(perChorus(1)).toBeLessThan(perChorus(EXPRESSION_DEFAULTS.focus));
  });
});

describe("the build through a Song, by Focus", () => {
  it("builds and settles less towards focus, and as before at 0.2", () => {
    const swing = (focus: number) => intensityAt(0.5, 0.65, false, buildDepth(focus)) - intensityAt(0.5, 0, false, buildDepth(focus));
    expect(swing(0.2)).toBeCloseTo(intensityAt(0.5, 0.65, false) - intensityAt(0.5, 0, false));
    expect(swing(EXPRESSION_DEFAULTS.focus)).toBeLessThan(swing(0.2));
    expect(swing(1)).toBeLessThan(swing(EXPRESSION_DEFAULTS.focus));
    expect(swing(1)).toBeGreaterThan(0);
  });
});
