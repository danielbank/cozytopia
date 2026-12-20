import { describe, expect, it } from "vitest";
import { createRng } from "./rng";
import { fillTail, kitFor, stepToSeconds, type BeatHit, type BeatVoice } from "./beat";

describe("swung steps", () => {
  it("straight: sixteenths are even quarters of the beat", () => {
    const beat = 60 / 90;
    expect([0, 1, 2, 3, 4].map((s) => stepToSeconds(s, 90, 0.5))).toEqual(
      [0, beat / 4, beat / 2, (3 * beat) / 4, beat].map((x) => expect.closeTo(x, 9)),
    );
  });

  it("swung: the offbeat eighth lands with the band, the sixteenths in between stay in order", () => {
    const beat = 60 / 80;
    const t = [0, 1, 2, 3, 4].map((s) => stepToSeconds(s, 80, 0.62));
    expect(t[2]).toBeCloseTo(0.62 * beat, 9);
    for (let i = 1; i < t.length; i++) expect(t[i]).toBeGreaterThan(t[i - 1]!);
    // Each sixteenth splits its eighth the way the offbeat splits the beat.
    expect((t[1]! - t[0]!) / (t[2]! - t[0]!)).toBeCloseTo(0.62, 9);
    expect((t[3]! - t[2]!) / (t[4]! - t[2]!)).toBeCloseTo(0.62, 9);
  });
});

describe("the kit", () => {
  it("on auto: brushes for ballads and a hushed band, the lo-fi kit otherwise", () => {
    expect(kitFor("auto", "ballad", 0.7)).toBe("brushes");
    expect(kitFor("auto", "swing", 0.1)).toBe("brushes");
    expect(kitFor("auto", "swing", 0.5)).toBe("beat");
    expect(kitFor("auto", "bossa", 0.5)).toBe("beat");
  });

  it("a chosen kit always plays", () => {
    expect(kitFor("beat", "ballad", 0.1)).toBe("beat");
    expect(kitFor("brushes", "swing", 0.9)).toBe("brushes");
  });
});

describe("the phrase-end fill", () => {
  const bar: BeatHit[] = [
    { step: 0, voice: "kick", velocity: 0.9 },
    { step: 4, voice: "snare", velocity: 0.8, lateMs: 15 },
    { step: 10, voice: "kick", velocity: 0.6 },
    { step: 12, voice: "snare", velocity: 0.8, lateMs: 15 },
    ...[0, 2, 4, 6, 8, 10, 12, 14].map((step) => ({ step, voice: "hat" as const, velocity: 0.4 })),
  ];
  const voices = new Set<BeatVoice>(["kick", "snare", "hat"]);
  const tail = (hits: BeatHit[]) =>
    hits
      .filter((h) => h.step >= 12)
      .map((h) => `${h.voice}@${h.step}`)
      .sort();

  it("changes only the end of the bar, keeping the head as it was", () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const fill = fillTail(bar, voices, createRng(seed), 0);
      expect(fill.filter((h) => h.step < 12)).toEqual(bar.filter((h) => h.step < 12));
      expect(tail(fill)).not.toEqual(tail(bar));
    }
  });

  it("a calm band's fills are softer: no snare-roll tail hits above 0.65", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const roll = fillTail(bar, voices, createRng(seed), 1).filter((h) => h.voice === "snare" && h.step >= 13);
      for (const h of roll) expect(h.velocity).toBeLessThanOrEqual(0.65);
    }
  });

  it("a calm band leans on the soft open-hat fill", () => {
    const breaths = (calm: number) => {
      let n = 0;
      for (let seed = 1; seed <= 300; seed++)
        if (fillTail(bar, voices, createRng(seed), calm).some((h) => h.voice === "kick" && h.step === 14)) n++;
      return n / 300;
    };
    expect(breaths(1)).toBeGreaterThan(breaths(0) + 0.3);
  });
});
