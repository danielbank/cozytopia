import { describe, expect, it } from "vitest";
import { chordName, parseChart, parseChord, chordTones, type Bar } from "./chords";
import { STANDARDS } from "./standards";
import { reharmonize } from "./reharm";
import { createRng } from "./rng";
import { degreeToMidi, leadSitsOut, planLeadChorus, randomMotif, sanitizeMotif } from "./motif";
import { EXPRESSION_DEFAULTS, keysFillScale, leadLayOut, turnaroundScale } from "./expression";
import {
  SEGUE_CHORD,
  segueEvents,
  VOICING_HIGH,
  VOICING_LOW,
  bassEvents,
  keysEvents,
  slotToSeconds,
  voiceChord,
  voicingPitchClasses,
} from "./theory";

describe("chords", () => {
  it("parses chart symbols relative to the tonic", () => {
    expect(parseChord("Bbmaj7", 7)).toEqual({ degree: 3, quality: "maj7" });
    expect(parseChord("Am7b5", 7)).toEqual({ degree: 2, quality: "m7b5" });
    expect(parseChord("C#m", 2)).toEqual({ degree: 11, quality: "m9" });
    expect(() => parseChord("Cfoo", 0)).toThrow();
  });

  it("splits bars and rejects three chords in a bar", () => {
    expect(parseChart("Cm7 F7 | Bbmaj7 |", 0)).toHaveLength(2);
    expect(() => parseChart("C D E", 0)).toThrow();
  });

  it("names chords in the playing key", () => {
    expect(chordName({ degree: 2, quality: "m9" }, 5)).toBe("Gm9");
  });
});

describe("standards", () => {
  it("has a repertoire of about twenty, all parseable", () => {
    expect(STANDARDS.length).toBeGreaterThanOrEqual(20);
    for (const s of STANDARDS) {
      expect(s.bars.length, s.id).toBeGreaterThanOrEqual(10);
      expect(new Set(STANDARDS.map((x) => x.id)).size).toBe(STANDARDS.length);
    }
  });

  it("Autumn Leaves is 32 bars in G minor", () => {
    const al = STANDARDS.find((s) => s.id === "autumn-leaves")!;
    expect(al.bars).toHaveLength(32);
    expect(chordName(al.bars[0]![0]!, al.key)).toBe("Cm7");
  });
});

describe("reharmonize", () => {
  const twoFiveOne: Bar[] = [[{ degree: 2, quality: "m7" }], [{ degree: 7, quality: "7" }], [{ degree: 0, quality: "maj7" }], [{ degree: 0, quality: "maj7" }]];

  it("keeps the bar count and never exceeds two chords per bar", () => {
    const rng = createRng(1);
    for (const s of STANDARDS) {
      const out = reharmonize(s.bars, 1, rng);
      expect(out).toHaveLength(s.bars.length);
      for (const bar of out) expect(bar.length).toBeLessThanOrEqual(2);
    }
  });

  it("varies between choruses at high amounts", () => {
    const rng = createRng(4);
    const names = (bars: Bar[]) => bars.map((b) => b.map((c) => chordName(c, 0)).join(" ")).join("|");
    const seen = new Set(Array.from({ length: 10 }, () => names(reharmonize(twoFiveOne, 1, rng))));
    expect(seen.size).toBeGreaterThan(3);
  });
});

describe("voicings", () => {
  it("drops the root and keeps 3rd and 7th first", () => {
    expect(voicingPitchClasses({ degree: 2, quality: "m9" }, 0)).toEqual([5, 0, 4, 9]);
  });

  it("stays in range and voice-leads through every Standard", () => {
    for (const s of STANDARDS) {
      let prev: number[] | null = null;
      for (const bar of s.bars) {
        for (const ch of bar) {
          const v = voiceChord(ch, s.key, prev);
          expect(v.length).toBeGreaterThan(2);
          expect(Math.min(...v)).toBeGreaterThanOrEqual(VOICING_LOW);
          expect(Math.max(...v)).toBeLessThanOrEqual(VOICING_HIGH);
          prev = v;
        }
      }
    }
  });
});

describe("rhythm section", () => {
  const al = STANDARDS.find((s) => s.id === "autumn-leaves")!;

  it("keys stay quiet while the Lead plays", () => {
    const rng = createRng(1);
    const busy = keysEvents(al.bars[0]!, al.key, null, 1, true, "swing", rng).events;
    expect(busy).toHaveLength(1);
  });

  it("bass stays in range and lands the root on the downbeat, in every feel", () => {
    const rng = createRng(2);
    for (const feel of ["swing", "ballad", "bossa", "blues"] as const) {
      for (let i = 0; i < 40; i++) {
        const ev = bassEvents(al.bars[i % 32]!, al.bars[(i + 1) % 32]!, al.key, 1, feel, rng);
        expect(ev[0]!.slot).toBe(0);
        for (const e of ev) {
          expect(e.notes[0]).toBeGreaterThanOrEqual(28);
          expect(e.notes[0]).toBeLessThanOrEqual(46);
        }
      }
    }
  });

  it("places offbeats at the swing ratio", () => {
    expect(slotToSeconds(1, 60, 0.6)).toBeCloseTo(0.6);
    expect(slotToSeconds(7, 60, 0.5)).toBeCloseTo(3.5);
  });
});

describe("motif development", () => {
  const al = STANDARDS.find((s) => s.id === "autumn-leaves")!;
  const motif = { degrees: [5, 6, 5, 3], durations: [1, 1, 2, 4] };

  it("sanitizes model input", () => {
    expect(sanitizeMotif({ degrees: [null], durations: [1] })).toBeNull();
    expect(sanitizeMotif({ degrees: [1, 2, 3], durations: [8, 8, 8] })!.degrees).toHaveLength(2);
    expect(sanitizeMotif(undefined)).toBeNull();
  });

  it("maps scale degrees in the key", () => {
    // G minor (dorian): degree 3 is B♭.
    expect(degreeToMidi(3, 7, "minor") % 12).toBe(10);
  });

  it("plans phrases with rests, in range, landing strong notes on chord tones", () => {
    const rng = createRng(9);
    const { perBar, leadBusy } = planLeadChorus(motif, al.bars, al.key, "minor", 0.4, rng);
    expect(perBar).toHaveLength(32);
    expect(leadBusy.some((b) => !b)).toBe(true); // it breathes
    expect(leadBusy.some((b) => b)).toBe(true);
    perBar.forEach((evs, i) => {
      for (const e of evs) {
        expect(e.notes[0]).toBeGreaterThanOrEqual(62);
        expect(e.notes[0]).toBeLessThanOrEqual(86);
        if (e.slot === 0 && e.length >= 2) {
          const tones = chordTones(al.bars[i]![0]!, al.key);
          expect(tones).toContain(e.notes[0]! % 12);
        }
      }
    });
  });

  it("doesn't repeat the same chorus twice", () => {
    const rng = createRng(11);
    const a = JSON.stringify(planLeadChorus(motif, al.bars, al.key, "minor", 0.5, rng).perBar);
    const b = JSON.stringify(planLeadChorus(motif, al.bars, al.key, "minor", 0.5, rng).perBar);
    expect(a).not.toBe(b);
  });

  it("rolls singable random motifs", () => {
    const rng = createRng(5);
    for (let i = 0; i < 20; i++) expect(sanitizeMotif(randomMotif(rng))).not.toBeNull();
  });
});

describe("the band at different intensities", () => {
  const bar: Bar = [{ degree: 2, quality: "m7" }];
  const next: Bar = [{ degree: 7, quality: "7" }];
  const seeds = Array.from({ length: 40 }, (_, i) => i + 1);

  it("bass: long notes when hushed, walking quarters when cooking", () => {
    for (const seed of seeds) {
      const hushed = bassEvents(bar, next, 0, 0.4, "swing", createRng(seed), 0.1);
      expect(hushed).toHaveLength(1);
      expect(hushed[0]!.length).toBeGreaterThan(6);
    }
    const walking = seeds.filter((seed) => bassEvents(bar, next, 0, 0.4, "swing", createRng(seed), 0.9).length === 4);
    expect(walking.length).toBeGreaterThan(seeds.length * 0.8);
  });

  it("keys: two-note shells when hushed, fuller voicings when cooking", () => {
    for (const seed of seeds) {
      const hushed = keysEvents(bar, 0, null, 0.4, false, "swing", createRng(seed), 0.1).events;
      const cooking = keysEvents(bar, 0, null, 0.4, false, "swing", createRng(seed), 0.9).events;
      expect(Math.max(...hushed.map((e) => e.notes.length))).toBeLessThanOrEqual(2);
      expect(Math.max(...cooking.map((e) => e.notes.length))).toBeGreaterThan(4);
    }
  });
});

describe("the lead's style", () => {
  const bars = STANDARDS.find((s) => s.id === "autumn-leaves")!.bars;
  const motif = { degrees: [3, 4, 5, 3], durations: [1, 1, 2, 4] };
  const seeds = Array.from({ length: 30 }, (_, i) => i + 1);
  const plan = (seed: number, talk: number, roam: number) =>
    planLeadChorus(motif, bars, 7, "minor", 0.4, createRng(seed), { talk, roam }).perBar.flat();
  const total = (f: (seed: number) => number) => seeds.reduce((sum, seed) => sum + f(seed), 0);

  it("a chatty lead plays many more notes than a sparse one", () => {
    expect(total((s) => plan(s, 1, 0.3).length)).toBeGreaterThan(total((s) => plan(s, 0, 0.3).length) * 1.5);
  });

  it("a wandering lead strays further from the tune than one close to it", () => {
    const pitches = (s: number, roam: number) => new Set(plan(s, 0.5, roam).flatMap((e) => e.notes)).size;
    expect(total((s) => pitches(s, 1))).toBeGreaterThan(total((s) => pitches(s, 0)) * 1.2);
  });

  it("turnaround runs into the next Chorus come about half as often at the default Focus", () => {
    const last = bars.length - 1;
    const runs = (turnaround: number) =>
      total((s) => (planLeadChorus(motif, bars, 7, "minor", 0.4, createRng(s), { talk: 0.5, roam: 0.3, turnaround }).perBar[last]!.filter((e) => e.slot >= 4).length >= 4 ? 1 : 0));
    expect(runs(turnaroundScale(EXPRESSION_DEFAULTS.focus))).toBeLessThan(runs(1) * 0.7);
  });
});

describe("the Lead laying out a Chorus", () => {
  it("never on the Song's first Chorus, and never two in a row", () => {
    expect(leadSitsOut(0, false, 1, 0)).toBe(false);
    expect(leadSitsOut(3, true, 1, 0)).toBe(false);
    expect(leadSitsOut(3, false, 1, 0)).toBe(true);
  });

  it("only towards focus: before Focus it always played", () => {
    expect(leadLayOut(0.2)).toBe(0);
    expect(leadLayOut(EXPRESSION_DEFAULTS.focus)).toBeGreaterThan(0.2);
  });
});

describe("the keys' top-voice fills", () => {
  it("come less often towards focus", () => {
    const bar = STANDARDS.find((s) => s.id === "autumn-leaves")!.bars[0]!;
    const fills = (scale: number) => {
      let n = 0;
      for (let seed = 1; seed <= 200; seed++) {
        const prev = keysEvents(bar, 0, null, 0.4, false, "swing", createRng(seed)).lastVoicing;
        const ev = keysEvents(bar, 0, prev, 0.4, false, "swing", createRng(seed * 7), 0.5, scale).events;
        if (ev.some((e) => e.notes.length === 1 && e.length < 1)) n++;
      }
      return n;
    };
    expect(fills(keysFillScale(EXPRESSION_DEFAULTS.focus))).toBeLessThan(fills(1) * 0.75);
  });
});

describe("the Segue's bridge bar", () => {
  it("plays the next Song's dominant, suspended, on keys and bass", () => {
    const nextKey = 3; // E♭
    const bridge = segueEvents(nextKey, null);
    const pcs = new Set(bridge.voicing.map((n) => ((n % 12) + 12) % 12));
    const dominant = (nextKey + 7) % 12; // B♭
    for (const pc of pcs) expect(chordTones(SEGUE_CHORD, nextKey).map((m) => m % 12)).toContain(pc);
    expect(bridge.bass[0]!.notes[0]! % 12).toBe(dominant);
    expect(bridge.keys[0]!.notes).toEqual(bridge.voicing);
  });

  it("keeps the drums light: a ride on each beat and no kick or snare", () => {
    const voices = segueEvents(0, null).drums.map((d) => d.voice);
    expect(voices.filter((v) => v === "ride")).toHaveLength(4);
    expect(voices).not.toContain("kick");
    expect(Math.max(...segueEvents(0, null).drums.map((d) => d.velocity))).toBeLessThan(0.35);
  });
});
