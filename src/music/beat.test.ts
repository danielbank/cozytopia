import { describe, expect, it } from "vitest";
import { createRng } from "./rng";
import { BUILTIN_BEATS, beatBar, defaultBeatFor, kitFor, sanitizeBeat, stepToSeconds, type BeatGrid, type BeatHit } from "./beat";

const GRID: BeatGrid = {
  bars: 2,
  rows: [
    { voice: "kick", steps: [0, 10, 16, 19], ghosts: [] },
    { voice: "hat", steps: [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30], ghosts: [] },
    { voice: "snare", steps: [4, 12, 20, 28], ghosts: [15] },
    { voice: "openhat", steps: [30], ghosts: [] },
  ],
};
const plain = { energy: 0.5, fill: false, settle: false };
const at = (hits: BeatHit[], voice: string) => hits.filter((h) => h.voice === voice).map((h) => h.step).sort((a, b) => a - b);

describe("playing a beat grid", () => {
  it("plays each bar of a two-bar grid in turn", () => {
    const rng = createRng(1);
    expect(at(beatBar(GRID, 0, { ...plain, rng }), "kick")).toEqual([0, 10]);
    expect(at(beatBar(GRID, 1, { ...plain, rng }), "kick")).toEqual([0, 3]);
    expect(at(beatBar(GRID, 2, { ...plain, rng }), "kick")).toEqual([0, 10]);
  });

  it("builds up: the first two voices from the top, then one more every four bars", () => {
    const rng = createRng(2);
    const voices = (bar: number) => [...new Set(beatBar(GRID, bar, { ...plain, rng }).map((h) => h.voice))].sort();
    expect(voices(0)).toEqual(["hat", "kick"]);
    expect(voices(3)).toEqual(["hat", "kick"]);
    expect(voices(4)).toEqual(["hat", "kick", "snare"]);
    expect(voices(7)).toEqual(["hat", "kick", "snare"]);
    expect(voices(9)).toEqual(["hat", "kick", "openhat", "snare"]);
  });

  it("after a Segue the drums carry on: every voice plays from the new Song's first bar", () => {
    const voices = [...new Set(beatBar(GRID, 0, { ...plain, built: true, rng: createRng(4) }).map((h) => h.voice))].sort();
    expect(voices).toEqual(["hat", "kick", "snare"]); // the open hat sits in the grid's second bar
    const second = [...new Set(beatBar(GRID, 1, { ...plain, built: true, rng: createRng(4) }).map((h) => h.voice))].sort();
    expect(second).toEqual(["hat", "kick", "openhat", "snare"]);
  });

  it("thins out before the ending: the last voice to join drops out", () => {
    const rng = createRng(3);
    const voices = new Set(beatBar(GRID, 21, { ...plain, settle: true, rng }).map((h) => h.voice));
    expect(voices.has("openhat")).toBe(false);
    expect(voices.has("snare")).toBe(true);
  });

  it("plays ghost notes much softer than the hits", () => {
    const hits = beatBar(GRID, 8, { ...plain, rng: createRng(4) }).filter((h) => h.voice === "snare");
    const ghost = hits.find((h) => h.step === 15)!;
    const backbeat = hits.find((h) => h.step === 4)!;
    expect(ghost.velocity).toBeLessThan(backbeat.velocity * 0.5);
  });

  it("a fill changes only the end of the phrase's last bar", () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const normal = beatBar(GRID, 9, { ...plain, rng: createRng(seed) });
      const fill = beatBar(GRID, 9, { ...plain, fill: true, rng: createRng(seed) });
      const head = (hits: BeatHit[]) => hits.filter((h) => h.step < 12).map((h) => `${h.voice}@${h.step}`).sort();
      const tail = (hits: BeatHit[]) => hits.filter((h) => h.step >= 12).map((h) => `${h.voice}@${h.step}`).sort();
      expect(head(fill)).toEqual(head(normal));
      expect(tail(fill)).not.toEqual(tail(normal));
    }
  });

  it("a calm band's fills are softer: no snare-roll tail hits above 0.65", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const hits = beatBar(GRID, 9, { ...plain, fill: true, calm: 1, rng: createRng(seed) });
      const roll = hits.filter((h) => h.voice === "snare" && h.step >= 13);
      for (const h of roll) expect(h.velocity).toBeLessThanOrEqual(0.65);
    }
  });

  it("a calm band leans on the soft open-hat fill", () => {
    const breaths = (calm: number) => {
      let n = 0;
      for (let seed = 1; seed <= 300; seed++) {
        const hits = beatBar(GRID, 9, { ...plain, fill: true, calm, rng: createRng(seed) });
        if (hits.some((h) => h.voice === "kick" && h.step === 14)) n++;
      }
      return n / 300;
    };
    expect(breaths(1)).toBeGreaterThan(breaths(0) + 0.3);
  });

  it("hits harder when the band is cooking", () => {
    const loud = (energy: number) => Math.max(...beatBar(GRID, 8, { ...plain, energy, rng: createRng(5) }).map((h) => h.velocity));
    expect(loud(0.9)).toBeGreaterThan(loud(0.5));
    expect(loud(0.9)).toBeLessThanOrEqual(1);
  });
});

describe("swung steps", () => {
  it("straight: sixteenths are even quarters of the beat", () => {
    const beat = 60 / 90;
    expect([0, 1, 2, 3, 4].map((s) => stepToSeconds(s, 90, 0.5))).toEqual([0, beat / 4, beat / 2, (3 * beat) / 4, beat].map((x) => expect.closeTo(x, 9)));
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

describe("grids from the program", () => {
  it("keeps a good grid as written", () => {
    expect(sanitizeBeat(GRID)).toEqual(GRID);
  });

  it("drops unknown voices, steps outside the grid, non-whole steps and empty rows; ghosts don't double hits", () => {
    expect(
      sanitizeBeat({
        bars: 1,
        rows: [
          { voice: "kick", steps: [0, 8, 16, 2.5, -1, 8] },
          { voice: "cowbell", steps: [4] },
          { voice: "snare", steps: [4, 12], ghosts: [12, 15, 40] },
          { voice: "hat", steps: [] },
          null,
        ],
      }),
    ).toEqual({ bars: 1, rows: [{ voice: "kick", steps: [0, 8], ghosts: [] }, { voice: "snare", steps: [4, 12], ghosts: [15] }] });
  });

  it("no grid without a valid length or any playable row", () => {
    expect(sanitizeBeat({ bars: 3, rows: [{ voice: "kick", steps: [0] }] })).toBeNull();
    expect(sanitizeBeat({ bars: 2, rows: [{ voice: "kazoo", steps: [0] }] })).toBeNull();
    expect(sanitizeBeat("boom")).toBeNull();
  });

  it("every built-in grid is valid, and every feel has one with a backbeat", () => {
    for (const { grid } of Object.values(BUILTIN_BEATS)) expect(sanitizeBeat(grid)).toEqual(grid);
    for (const feel of ["swing", "ballad", "bossa", "modal", "blues"]) {
      const voices = defaultBeatFor(feel).rows.map((r) => r.voice);
      expect(voices, feel).toContain("kick");
      expect(voices.some((v) => v === "snare" || v === "rim"), feel).toBe(true);
    }
  });
});
