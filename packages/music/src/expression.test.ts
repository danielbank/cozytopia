import { describe, expect, it } from "vitest";
import { COOKING } from "./theory";
import {
  EXPRESSION_DEFAULTS,
  buildDepth,
  busLevelDb,
  byFocus,
  calmness,
  drumFill,
  laidBackMs,
  roomReturnDb,
  sectionIntensity,
  swingRatio,
  wobbleDepths,
  WOW,
} from "./expression";
import { sectionLift } from "./arrangement";

describe("the intensity through a Song's Sections", () => {
  const A = { name: "A", bars: 8 } as const;
  const lifts = {
    intro: sectionLift({ name: "intro", bars: 4 }, 0),
    A: sectionLift(A, 3),
    B: sectionLift({ name: "B", bars: 8 }, 3),
    A2: sectionLift({ name: "A2", bars: 8 }, 3),
    outroStart: sectionLift({ name: "outro", bars: 4 }, 0),
    outroEnd: sectionLift({ name: "outro", bars: 4 }, 3),
  };

  it("is low in the Intro, middling in A, dips in B, peaks in A′ and falls through the Outro", () => {
    expect(lifts.intro).toBeLessThan(lifts.A);
    expect(lifts.B).toBeLessThan(lifts.A);
    expect(lifts.A2).toBeGreaterThan(lifts.A);
    expect(Math.max(...Object.values(lifts))).toBe(lifts.A2);
    expect(lifts.outroEnd).toBeLessThan(lifts.outroStart);
    expect(lifts.outroStart).toBeLessThan(lifts.A);
  });

  it("at the default setting never reaches cooking, even at the peak", () => {
    expect(sectionIntensity(EXPRESSION_DEFAULTS.intensity, lifts.A2, false)).toBeLessThan(COOKING);
  });

  it("'steady' holds it flat at the setting", () => {
    for (const l of Object.values(lifts)) expect(sectionIntensity(0.7, l, true)).toBe(0.7);
  });

  it("stays between hushed and cooking", () => {
    expect(sectionIntensity(0, lifts.intro, false)).toBe(0);
    expect(sectionIntensity(1, lifts.A2, false)).toBe(1);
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

  it("tape wobble: none at zero, a slow wow on the whole mix at the default, extra on the keys only past it", () => {
    expect(wobbleDepths(0)).toMatchObject({ mix: 0, keys: 0 });
    // The default is about 0.3% of pitch on the mix (depth 0.2 at 0.5 Hz) and nothing extra on the keys.
    expect(wobbleDepths(EXPRESSION_DEFAULTS.wobble).mix).toBeCloseTo(0.2, 9);
    expect(wobbleDepths(EXPRESSION_DEFAULTS.wobble).keys).toBe(0);
    const w = wobbleDepths(1);
    expect(w.mix).toBeGreaterThan(0.2);
    expect(w.mix).toBeLessThanOrEqual(0.45);
    expect(w.keys).toBeGreaterThan(0);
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
  /** Fills per 32 bars, averaged over many rolls, the last one forced (into the Hook). */
  const per32 = (focus: number) => {
    let n = 0;
    const rolls = 200;
    for (let k = 0; k < rolls; k++) for (let b = 0; b < 32; b++) if (drumFill(b, b === 31, focus, (k + 0.5) / rolls)) n++;
    return n / rolls;
  };

  it("always fills into the Hook's return, even at deep focus", () => {
    expect(drumFill(31, true, 1, 0.999)).toBe(true);
  });

  it("never fills the middle of a phrase", () => {
    for (const b of [0, 1, 2, 4, 5, 6, 8]) expect(drumFill(b, false, 0, 0)).toBe(false);
  });

  it("plays today's ~6 fills in 32 bars at 0.2, and one or two at the default", () => {
    expect(per32(0.2)).toBeCloseTo(6, 0);
    expect(per32(EXPRESSION_DEFAULTS.focus)).toBeCloseTo(1.75, 1);
    expect(per32(1)).toBeLessThan(per32(EXPRESSION_DEFAULTS.focus));
  });
});

describe("how far a Song's Sections move the band, by Focus", () => {
  it("moves less towards focus, and fully at 0.2", () => {
    const lift = sectionLift({ name: "A2", bars: 8 }, 0) - sectionLift({ name: "intro", bars: 4 }, 0);
    const swing = (focus: number) => sectionIntensity(0.5, lift, false, buildDepth(focus)) - 0.5;
    expect(swing(0.2)).toBeCloseTo(lift);
    expect(swing(EXPRESSION_DEFAULTS.focus)).toBeLessThan(swing(0.2));
    expect(swing(1)).toBeLessThan(swing(EXPRESSION_DEFAULTS.focus));
    expect(swing(1)).toBeGreaterThan(0);
  });
});
