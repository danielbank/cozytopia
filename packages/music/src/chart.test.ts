import { describe, expect, it } from "vitest";
import { guideTones, playedChart, parseChart } from "./chords";
import { reharmonize } from "./reharm";
import { STANDARDS } from "./standards";
import { createRng } from "./rng";

describe("playedChart: the Vamp the Radio's chord strip shows", () => {
  const original = parseChart("Dm7 | G7 | Cmaj7 | Cmaj7 |", 0);

  it("names each bar's chords in the playing key", () => {
    const chart = playedChart(original, original, 0);
    expect(chart.map((b) => b.chords)).toEqual([["Dm7"], ["G7"], ["Cmaj7"], ["Cmaj7"]]);
    expect(chart.every((b) => !b.reharmonized)).toBe(true);
  });

  it("follows the key the band plays in", () => {
    expect(playedChart(original, original, 5)[0]!.chords).toEqual(["Gm7"]);
  });

  it("marks a bar whose roots moved (a tritone sub), not one that only gained colour", () => {
    const played = parseChart("Dm9 | Db9 | Cmaj9 | Cmaj7 |", 0);
    expect(playedChart(played, original, 0).map((b) => b.reharmonized)).toEqual([false, true, false, false]);
  });

  it("marks a bar that gained a chord (an inserted ii or a backdoor)", () => {
    const played = parseChart("Dm7 | Fm9 Bb9 | Cmaj7 | Cmaj7 |", 0);
    expect(playedChart(played, original, 0)[1]).toEqual({ chords: ["Fm9", "B♭9"], reharmonized: true, hook: false });
  });

  it("keeps one entry per bar for every Standard, however it's reharmonized", () => {
    const rng = createRng(7);
    for (const s of STANDARDS) {
      const chart = playedChart(reharmonize(s.bars, 1, rng), s.bars, 0);
      expect(chart, s.id).toHaveLength(s.bars.length);
      expect(
        chart.every((b) => b.chords.length >= 1 && b.chords.length <= 2),
        s.id,
      ).toBe(true);
    }
  });
});

describe("guide tones", () => {
  it("are the 3rd and 7th, with the root only when asked", () => {
    expect(guideTones({ degree: 7, quality: "7" }, 0).sort((a, b) => a - b)).toEqual([5, 11]);
    expect(guideTones({ degree: 1, quality: "9" }, 0, true).sort((a, b) => a - b)).toEqual([1, 5, 11]);
    expect(guideTones({ degree: 0, quality: "69" }, 0).sort((a, b) => a - b)).toEqual([4, 9]);
    expect(guideTones({ degree: 7, quality: "7sus" }, 0).sort((a, b) => a - b)).toEqual([0, 5]);
  });
});
