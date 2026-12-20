import { describe, expect, it } from "vitest";
import { colourReharm, recolourFrom, reharmVamp, reharmonize } from "./reharm";
import { substituted, type Bar } from "./chords";
import { STANDARDS } from "./standards";
import { createRng } from "./rng";

describe("Colour: how far the band reharmonizes", () => {
  it("colours every chord from the default 0.4 up", () => {
    expect(colourReharm(0.4)).toEqual({ amount: 0.4 * 1.1, extend: 1 });
  });

  it("gets richer as it rises, and clamps", () => {
    expect(colourReharm(1).amount).toBeGreaterThan(colourReharm(0.4).amount);
    expect(colourReharm(0).amount).toBeLessThan(colourReharm(0.4).amount);
    expect(colourReharm(2)).toEqual(colourReharm(1));
    expect(colourReharm(-1)).toEqual(colourReharm(0));
  });

  it("leaves every chord as written at plain, with no substitutions", () => {
    for (const s of STANDARDS) {
      const { amount, extend } = colourReharm(0);
      expect(reharmonize(s.bars, amount, createRng(5), extend)).toEqual(s.bars.map((b) => [...b]));
    }
  });

  it("colours fewer chords towards plain", () => {
    const changed = (colour: number) => {
      const rng = createRng(11);
      let n = 0;
      for (const s of STANDARDS) {
        const { amount, extend } = colourReharm(colour);
        reharmonize(s.bars, amount, rng, extend).forEach((b, i) => (n += b.filter((c, j) => c.quality !== s.bars[i]![j]?.quality).length));
      }
      return n;
    };
    expect(changed(0.1)).toBeLessThan(changed(0.3));
    expect(changed(0.3)).toBeLessThan(changed(0.6));
  });
});

describe("recolourFrom: the Colour moved mid-Section", () => {
  const played: Bar[] = [0, 1, 2, 3].map((d) => [{ degree: d, quality: "maj7" }]);
  const fresh: Bar[] = [0, 1, 2, 3].map((d) => [{ degree: d, quality: "maj9" }]);

  it("keeps the bars already played or scheduled and takes the fresh roll from the next one", () => {
    expect(recolourFrom(played, fresh, 2)).toEqual([played[0], played[1], fresh[2], fresh[3]]);
  });

  it("changes nothing from past the end, and everything from the top", () => {
    expect(recolourFrom(played, fresh, 4)).toEqual(played);
    expect(recolourFrom(played, fresh, 0)).toEqual(fresh);
  });
});

describe("a Song's Substitutions on a Vamp", () => {
  it("never substitute a bar asked to keep its chords (the Hook's), only colour it", () => {
    const rng = createRng(3);
    for (let k = 0; k < 20; k++) {
      for (const s of STANDARDS) {
        const vamp = s.vamps[0]!.bars;
        const keep = (i: number) => i % 4 < 2;
        const played = reharmVamp(vamp, 1, rng, keep);
        played.forEach((bar, i) => {
          if (keep(i)) expect(substituted(bar, vamp[i]), `${s.id} bar ${i}`).toBe(false);
        });
      }
    }
  });

  it("do substitute the other bars at full Colour, somewhere", () => {
    const rng = createRng(4);
    const any = STANDARDS.some((s) => reharmVamp(s.vamps[0]!.bars, 1, rng).some((bar, i) => substituted(bar, s.vamps[0]!.bars[i])));
    expect(any).toBe(true);
  });
});
