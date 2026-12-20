import { describe, expect, it } from "vitest";
import {
  SECTION_PLANS,
  hookBar,
  hookVampBars,
  layoutSections,
  leadRole,
  pickPlan,
  planWeights,
  songBars,
  textureAt,
  vampBarAt,
  type PlanName,
} from "./arrangement";

const share = (focus: number) => {
  const n = 2000;
  const counts: Record<PlanName, number> = { standard: 0, short: 0, long: 0 };
  for (let k = 0; k < n; k++) counts[pickPlan(focus, (k + 0.5) / n)]++;
  return { standard: counts.standard / n, short: counts.short / n, long: counts.long / n };
};

describe("Section plans", () => {
  it("lay out as decided: standard 32 bars, short 20, long 44", () => {
    const shape = (p: PlanName) => SECTION_PLANS[p].map((s) => `${s.name}${s.bars}`).join(" ");
    expect(shape("standard")).toBe("intro4 A8 B8 A28 outro4");
    expect(shape("short")).toBe("intro2 A8 A28 outro2");
    expect(shape("long")).toBe("intro4 A8 B8 A28 B4 A28 outro4");
    expect(songBars(layoutSections(SECTION_PLANS.standard, 2))).toBe(32);
    expect(songBars(layoutSections(SECTION_PLANS.short, 2))).toBe(20);
    expect(songBars(layoutSections(SECTION_PLANS.long, 2))).toBe(44);
  });

  it("lay each Section out from the bar after the last", () => {
    const starts = layoutSections(SECTION_PLANS.long, 2).map((s) => s.start);
    expect(starts).toEqual([0, 4, 12, 20, 28, 32, 40]);
  });

  it("pick the standard plan most often at the default Focus", () => {
    const s = share(0.7);
    expect(s.standard).toBeGreaterThan(s.short);
    expect(s.standard).toBeGreaterThan(s.long);
  });

  it("deep focus favours plans without B; lively favours the long one", () => {
    expect(share(1).short).toBeGreaterThan(share(0).short);
    expect(share(1).short).toBeGreaterThan(share(1).long);
    expect(share(0).long).toBeGreaterThan(share(1).long);
    expect(share(0).long).toBeGreaterThan(share(0).short);
  });

  it("keep every plan possible at any Focus", () => {
    for (const f of [0, 0.5, 1]) {
      const w = planWeights(f);
      expect(Math.min(w.standard, w.short, w.long)).toBeGreaterThan(0);
    }
  });
});

describe("Vamps per Section", () => {
  it("A and A′ loop the main Vamp, B the second", () => {
    const sections = layoutSections(SECTION_PLANS.long, 2);
    for (const s of sections) expect(s.vamp, s.name).toBe(s.name === "B" ? 1 : 0);
    expect(sections.some((s) => s.thin)).toBe(false);
  });

  it("with only one Vamp, B reuses it, thinner: no hats, kick only, keys an octave up", () => {
    const b = layoutSections(SECTION_PLANS.standard, 1).find((s) => s.name === "B")!;
    expect(b).toMatchObject({ vamp: 0, thin: true });
    expect(textureAt(b, 0, false)).toEqual({ out: [], drums: "kick", keysUp: 12 });
  });

  it("loops the Vamp from its top; the Intro turns around into the A; the Outro tags back to the Vamp's first bar", () => {
    expect(Array.from({ length: 8 }, (_, b) => vampBarAt({ name: "A", bars: 8 }, b, 4))).toEqual([0, 1, 2, 3, 0, 1, 2, 3]);
    expect(Array.from({ length: 4 }, (_, b) => vampBarAt({ name: "intro", bars: 4 }, b, 8))).toEqual([4, 5, 6, 7]);
    expect(Array.from({ length: 2 }, (_, b) => vampBarAt({ name: "intro", bars: 2 }, b, 4))).toEqual([2, 3]);
    expect(Array.from({ length: 4 }, (_, b) => vampBarAt({ name: "outro", bars: 4 }, b, 8))).toEqual([6, 7, 0, 1]);
  });
});

describe("the Hook's place", () => {
  it("opens every A and A′ and comes back four bars in, each followed by two answer bars", () => {
    for (const name of ["A", "A2"] as const) {
      expect(Array.from({ length: 8 }, (_, b) => leadRole({ name, bars: 8 }, b))).toEqual([
        "hook",
        "hook",
        "answer",
        "answer",
        "hook",
        "hook",
        "answer",
        "answer",
      ]);
    }
  });

  it("never plays in the Intro or B", () => {
    for (const s of [
      { name: "intro", bars: 4 },
      { name: "B", bars: 8 },
      { name: "B", bars: 4 },
    ] as const) {
      for (let b = 0; b < s.bars; b++) expect(hookBar(s, b)).toBe(false);
    }
    expect(Array.from({ length: 8 }, (_, b) => leadRole({ name: "B", bars: 8 }, b)).every((r) => r === "free")).toBe(true);
  });

  it("the Outro ends on the Hook's first bar, before the bridge bar", () => {
    expect(Array.from({ length: 4 }, (_, b) => leadRole({ name: "outro", bars: 4 }, b))).toEqual(["free", "free", "hook-start", null]);
    expect(Array.from({ length: 2 }, (_, b) => leadRole({ name: "outro", bars: 2 }, b))).toEqual(["hook-start", null]);
  });

  it("knows which Vamp bars sit under the Hook", () => {
    expect([...hookVampBars(8)].sort()).toEqual([0, 1, 4, 5]);
    expect([...hookVampBars(4)].sort()).toEqual([0, 1]);
  });
});

describe("who plays where", () => {
  it("the Intro is the keys, with a soft hat or no drums", () => {
    expect(textureAt({ name: "intro", bars: 4, thin: false }, 0, true)).toEqual({ out: ["bass", "lead"], drums: "hat", keysUp: 0 });
    expect(textureAt({ name: "intro", bars: 4, thin: false }, 0, false).drums).toBe("none");
  });

  it("in the Outro the players drop out one by one: the drums, then the bass", () => {
    const outro = { name: "outro" as const, bars: 4, thin: false };
    expect(textureAt(outro, 0, false).out).toEqual(["drums"]);
    expect(textureAt(outro, 1, false).out).toEqual(["drums", "bass"]);
    expect(textureAt(outro, 2, false).out).toEqual(["drums", "bass"]);
  });
});
