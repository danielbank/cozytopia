import { describe, expect, it } from "vitest";
import { chorusChart, parseChart } from "./chords";
import { reharmonize } from "./reharm";
import { STANDARDS } from "./standards";
import { createRng } from "./rng";

describe("chorusChart: the Changes the Radio's chord strip shows", () => {
  const original = parseChart("Dm7 | G7 | Cmaj7 | Cmaj7 |", 0);

  it("names each bar's chords in the playing key", () => {
    const chart = chorusChart(original, original, 0);
    expect(chart.map((b) => b.chords)).toEqual([["Dm7"], ["G7"], ["Cmaj7"], ["Cmaj7"]]);
    expect(chart.every((b) => !b.reharmonized)).toBe(true);
  });

  it("follows the key the band plays in", () => {
    expect(chorusChart(original, original, 5)[0]!.chords).toEqual(["Gm7"]);
  });

  it("marks a bar whose roots moved (a tritone sub), not one that only gained colour", () => {
    const played = parseChart("Dm9 | Db9 | Cmaj9 | Cmaj7 |", 0);
    expect(chorusChart(played, original, 0).map((b) => b.reharmonized)).toEqual([false, true, false, false]);
  });

  it("marks a bar that gained a chord (an inserted ii or a backdoor)", () => {
    const played = parseChart("Dm7 | Fm9 Bb9 | Cmaj7 | Cmaj7 |", 0);
    expect(chorusChart(played, original, 0)[1]).toEqual({ chords: ["Fm9", "B♭9"], reharmonized: true, pinned: false });
  });

  it("keeps one entry per bar for every Standard, however it's reharmonized", () => {
    const rng = createRng(7);
    for (const s of STANDARDS) {
      const chart = chorusChart(reharmonize(s.bars, 1, rng), s.bars, 0);
      expect(chart, s.id).toHaveLength(s.bars.length);
      expect(chart.every((b) => b.chords.length >= 1 && b.chords.length <= 2), s.id).toBe(true);
    }
  });
});

describe("chorusChart with pins", () => {
  const original = parseChart("Dm7 | G7 | Cmaj7 | Cmaj7 |", 0);
  it("marks pinned bars as pinned, not as the band's own reharmonizing", () => {
    const played = parseChart("Dm7 | Db9 | Cmaj7 | Cmaj7 |", 0);
    const chart = chorusChart(played, original, 0, new Set([1]));
    expect(chart[1]).toEqual({ chords: ["D♭9"], reharmonized: false, pinned: true });
    expect(chart[0]!.pinned).toBe(false);
  });
});
