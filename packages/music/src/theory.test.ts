import { describe, expect, it } from "vitest";
import { chordName, parseChart, parseChord, chordTones, type Bar } from "./chords";
import { STANDARDS } from "./standards";
import { reharmonize } from "./reharm";
import { createRng } from "./rng";
import { degreeToMidi, isStrong, planLeadSection, randomMotif, sanitizeMotif, type LeadBar } from "./motif";
import { leadRole } from "./arrangement";
import { EXPRESSION_DEFAULTS, turnaroundScale } from "./expression";
import { SEGUE_CHORD, segueEvents, VOICING_HIGH, VOICING_LOW, slotToSeconds, voiceChord, voicingPitchClasses } from "./theory";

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
  const twoFiveOne: Bar[] = [
    [{ degree: 2, quality: "m7" }],
    [{ degree: 7, quality: "7" }],
    [{ degree: 0, quality: "maj7" }],
    [{ degree: 0, quality: "maj7" }],
  ];

  it("keeps the bar count and never exceeds two chords per bar", () => {
    const rng = createRng(1);
    for (const s of STANDARDS) {
      const out = reharmonize(s.bars, 1, rng);
      expect(out).toHaveLength(s.bars.length);
      for (const bar of out) expect(bar.length).toBeLessThanOrEqual(2);
    }
  });

  it("varies between rolls at high amounts", () => {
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

  /** An eight-bar Section's chords from the Changes, and what the Lead does in each bar. */
  const roles = (name: "A" | "B") => Array.from({ length: 8 }, (_, b): LeadBar => ({ role: leadRole({ name, bars: 8 }, b) }));
  const aBars = al.bars.slice(0, 8);

  it("plans an A in range, landing the answers' strong notes on chord tones", () => {
    const { perBar, leadBusy } = planLeadSection(motif, aBars, roles("A"), al.key, "minor", 0.4, createRng(9));
    expect(perBar).toHaveLength(8);
    expect(leadBusy.some((b) => b)).toBe(true);
    perBar.forEach((evs, i) => {
      for (const e of evs) {
        expect(e.notes[0]).toBeGreaterThanOrEqual(62);
        expect(e.notes[0]).toBeLessThanOrEqual(86);
        if (i % 4 >= 2 && e.slot === 0 && e.length >= 2) {
          const tones = chordTones(aBars[i]![0]!, al.key);
          expect(tones).toContain(e.notes[0]! % 12);
        }
      }
    });
  });

  it("answers the Hook differently each time round", () => {
    const rng = createRng(11);
    const answers = () =>
      JSON.stringify(planLeadSection(motif, aBars, roles("A"), al.key, "minor", 0.5, rng).perBar.filter((_, i) => i % 4 >= 2));
    expect(answers()).not.toBe(answers());
  });

  it("rolls singable random motifs", () => {
    const rng = createRng(5);
    for (let i = 0; i < 20; i++) expect(sanitizeMotif(randomMotif(rng))).not.toBeNull();
  });
});

describe("the lead's style", () => {
  const bars = STANDARDS.find((s) => s.id === "autumn-leaves")!.bars.slice(16, 24);
  const motif = { degrees: [3, 4, 5, 3], durations: [1, 1, 2, 4] };
  const free: LeadBar[] = bars.map(() => ({ role: "free" }));
  const seeds = Array.from({ length: 30 }, (_, i) => i + 1);
  const plan = (seed: number, talk: number, roam: number) =>
    planLeadSection(motif, bars, free, 7, "minor", 0.4, createRng(seed), { talk, roam }).perBar.flat();
  const total = (f: (seed: number) => number) => seeds.reduce((sum, seed) => sum + f(seed), 0);

  it("a chatty lead plays many more notes than a sparse one", () => {
    expect(total((s) => plan(s, 1, 0.3).length)).toBeGreaterThan(total((s) => plan(s, 0, 0.3).length) * 1.5);
  });

  it("a wandering lead strays further from the tune than one close to it", () => {
    const pitches = (s: number, roam: number) => new Set(plan(s, 0.5, roam).flatMap((e) => e.notes)).size;
    expect(total((s) => pitches(s, 1))).toBeGreaterThan(total((s) => pitches(s, 0)) * 1.2);
  });

  it("runs up into the Hook at the end of a B about half as often at the default Focus", () => {
    const last = bars.length - 1;
    const runs = (turnaround: number) =>
      total((s) =>
        planLeadSection(motif, bars, free, 7, "minor", 0.4, createRng(s), { talk: 0.5, roam: 0.3, turnaround }).perBar[last]!.filter(
          (e) => e.slot >= 4,
        ).length >= 4
          ? 1
          : 0,
      );
    expect(runs(turnaroundScale(EXPRESSION_DEFAULTS.focus))).toBeLessThan(runs(1) * 0.7);
  });

  it("keeps strong notes strong: on the beat, or held", () => {
    expect(isStrong(0, 0.85)).toBe(true);
    expect(isStrong(3, 1.85)).toBe(true);
    expect(isStrong(3, 0.85)).toBe(false);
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
