import { describe, expect, it } from "vitest";
import { chordName, parseChart } from "./chords";
import { applyPins, pinKey, reharmonize, repeatReharm, substitutionsFor } from "./reharm";
import { reharmReroll } from "./expression";
import type { Bar } from "./chords";
import { STANDARDS } from "./standards";
import { createRng } from "./rng";

const names = (bar: readonly { degree: number; quality: Parameters<typeof chordName>[0]["quality"] }[]) => bar.map((c) => chordName(c, 0)).join(" ");

describe("substitutionsFor: what a listener can pin on a bar", () => {
  const ii_V_I = parseChart("Dm7 | G7 | Cmaj7 | Cmaj7 |", 0);

  it("offers a dominant going home a richer colour, a tritone sub and a backdoor", () => {
    const subs = substitutionsFor(ii_V_I, 1);
    expect(subs.map((s) => s.kind)).toEqual(["colour", "tritone", "backdoor"]);
    expect(names(subs[0]!.bar)).toBe("G13");
    expect(names(subs[1]!.bar)).toBe("D♭9");
    expect(names(subs[2]!.bar)).toBe("Fm9 B♭9");
  });

  it("doesn't offer a ii in front when the bar before already is that ii", () => {
    expect(substitutionsFor(ii_V_I, 1).some((s) => s.kind === "two")).toBe(false);
    // Into a minor chord there's no backdoor, so the ii has room among the three.
    const bare = parseChart("Fmaj7 | A7 | Dm7 | Dm7 |", 0);
    expect(names(substitutionsFor(bare, 1).find((s) => s.kind === "two")!.bar)).toBe("Em9 A7");
  });

  it("a dominant into a minor chord colours as 7♭9", () => {
    const minor = parseChart("Em7b5 | A7 | Dm7 | Dm7 |", 0);
    expect(names(substitutionsFor(minor, 1)[0]!.bar)).toBe("A7♭9");
  });

  it("a tonic bar only gets the richer colour", () => {
    expect(substitutionsFor(ii_V_I, 2).map((s) => s.kind)).toEqual(["colour"]);
  });

  it("keeps the first three when more apply: colour, tritone, backdoor before a ii", () => {
    const home = parseChart("Cmaj7 | G7 | Cmaj7 | Cmaj7 |", 0);
    expect(substitutionsFor(home, 1).map((s) => s.kind)).toEqual(["colour", "tritone", "backdoor"]);
  });

  it("never offers more than three, and every offer is a real change, for every bar of every Standard", () => {
    for (const s of STANDARDS) {
      s.bars.forEach((bar, i) => {
        const subs = substitutionsFor(s.bars, i);
        expect(subs.length, `${s.id} bar ${i}`).toBeLessThanOrEqual(3);
        for (const sub of subs) {
          expect(sub.bar.length).toBeGreaterThanOrEqual(1);
          expect(sub.bar.length).toBeLessThanOrEqual(2);
          expect(JSON.stringify(sub.bar), `${s.id} bar ${i} ${sub.kind}`).not.toBe(JSON.stringify(bar));
        }
      });
    }
  });
});

describe("applyPins: the listener's pins over the band's reharmonizing", () => {
  const standard = STANDARDS[0]!;
  const sub = substitutionsFor(standard.bars, standard.bars.findIndex((_, i) => substitutionsFor(standard.bars, i).length > 0));

  it("plays a pinned bar on every Chorus, whatever the band rolls", () => {
    const i = standard.bars.findIndex((_, j) => substitutionsFor(standard.bars, j).length > 0);
    const pin = substitutionsFor(standard.bars, i)[0]!.bar;
    const pins = { [pinKey(standard.id, i)]: pin };
    const rng = createRng(3);
    for (let chorus = 0; chorus < 5; chorus++) {
      const played = applyPins(reharmonize(standard.bars, 1, rng), standard.id, pins);
      expect(played[i]).toEqual(pin);
      expect(played).toHaveLength(standard.bars.length);
    }
    expect(sub.length).toBeGreaterThan(0);
  });

  it("only applies to its own Standard", () => {
    const played = reharmonize(standard.bars, 0, createRng(1));
    expect(applyPins(played, standard.id, { [pinKey("some-other-song", 0)]: [{ degree: 6, quality: "9" }] })).toEqual(played);
  });
});

describe("repeating a Song's reharm", () => {
  const base: Bar[] = [[{ degree: 0, quality: "maj9" }], [{ degree: 2, quality: "m9" }], [{ degree: 7, quality: "13" }], [{ degree: 0, quality: "69" }]];
  const fresh: Bar[] = [[{ degree: 0, quality: "maj7" }], [{ degree: 2, quality: "m11" }], [{ degree: 1, quality: "9" }], [{ degree: 0, quality: "maj9" }]];

  it("plays the Song's reharm again when nothing re-rolls", () => {
    expect(repeatReharm(base, fresh, 0, createRng(1))).toEqual(base);
  });

  it("takes every bar fresh when everything re-rolls", () => {
    expect(repeatReharm(base, fresh, 1, createRng(1))).toEqual(fresh);
  });

  it("re-rolls about the share of bars asked for", () => {
    const rng = createRng(7);
    let changed = 0;
    const trials = 2000;
    for (let t = 0; t < trials; t++) changed += repeatReharm(base, fresh, 1 / 8, rng).filter((b, i) => b !== base[i]).length;
    expect(changed / (trials * base.length)).toBeCloseTo(1 / 8, 1);
  });

  it("re-rolls fewer bars towards focus, and about today's share at 0.2", () => {
    expect(reharmReroll(1)).toBeLessThan(reharmReroll(0.7));
    expect(reharmReroll(0.7)).toBeLessThan(reharmReroll(0.2));
    expect(reharmReroll(0)).toBeCloseTo(1 / 3);
  });
});
