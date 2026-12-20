import { describe, expect, it } from "vitest";
import { chordRootPc, type Bar } from "./chords";
import { stepToSeconds, type BeatHit } from "./beat";
import { swingRatio, EXPRESSION_DEFAULTS } from "./expression";
import {
  DEFAULT_BOUNCE,
  GROOVES,
  SNARE_ENTRY_BAR,
  bassRow,
  chordAt,
  eighthSwing,
  grooveBass,
  grooveDrums,
  grooveFor,
  grooveKeys,
  grooveSwing,
  keysRow,
  stepSeconds,
  type Groove,
} from "./groove";
import { createRng } from "./rng";
import { bassPitch, voicingPitchClasses } from "./theory";

const g = (id: string) => GROOVES.find((x) => x.id === id)!;
const steps = (row: string) => [...row].flatMap((c, i) => (c === "." ? [] : [i]));
const at = (hits: BeatHit[], voice: string) =>
  hits
    .filter((h) => h.voice === voice)
    .map((h) => h.step)
    .sort((a, b) => a - b);

// Bb major's ii–V–I–VI-ish cell in F: Bbmaj7 | A7 | Dm7 | Cm7 F7 (key F = 5).
const KEY = 5;
const BARS: Bar[] = [
  [{ degree: 5, quality: "maj7" }],
  [{ degree: 4, quality: "7" }],
  [{ degree: 9, quality: "m7" }],
  [
    { degree: 7, quality: "m7" },
    { degree: 0, quality: "7" },
  ],
];
const plainKeys = { pushedIn: false, density: 0.5, leadBusy: false, energy: 0.5, fillScale: 0 };
const plainBass = { density: 0.5, energy: 0.5 };
const plainDrums = { energy: 0.5, density: 0.5, fill: false, settle: false, built: true };

describe("the Groove library", () => {
  it("has six Grooves, Bounce 0 to 5 in order, every row 16 steps of known marks", () => {
    expect(GROOVES.map((x) => x.id)).toEqual(["G0", "G1", "G2", "G3", "G4", "G5"]);
    GROOVES.forEach((x, i) => expect(x.bounce).toBe(i));
    for (const x of GROOVES) {
      for (const bar of x.bars) {
        for (const row of [bar.kick, bar.snare, bar.hat, bar.keys, bar.bass].filter((r): r is string => r !== undefined)) {
          expect(row, x.id).toMatch(/^[.XxogO]{16}$/);
        }
      }
    }
  });

  it("Bounce picks the Groove, rounded and kept within 0–5", () => {
    expect(grooveFor(0).id).toBe("G0");
    expect(grooveFor(DEFAULT_BOUNCE).id).toBe("G2");
    expect(grooveFor(4.4).id).toBe("G4");
    expect(grooveFor(9).id).toBe("G5");
    expect(grooveFor(-3).id).toBe("G0");
    expect(grooveFor(Number.NaN).id).toBe("G2");
  });

  it("a bar with no keys row repeats the keys of the bar before; a bar with no bass row has the bass copy the kick", () => {
    const custom: Groove = {
      id: "T",
      bounce: 0,
      label: "test",
      swing: 0.6,
      snareLateMs: 0,
      bars: [
        { kick: "X.......X.......", snare: "................", hat: "................", keys: "X.....x........." },
        { kick: "X..x............", snare: "................", hat: "................" },
      ],
    };
    expect(keysRow(custom, 1)).toBe("X.....x.........");
    expect(bassRow(custom, 1)).toBe("X..x............");
    expect(bassRow(g("G3"), 0)).toBe(g("G3").bars[0]!.bass);
  });

  it("a bar's chords share it evenly", () => {
    expect(chordAt(BARS[3]!, 7)).toEqual(BARS[3]![0]);
    expect(chordAt(BARS[3]!, 8)).toEqual(BARS[3]![1]);
    expect(chordAt(BARS[0]!, 15)).toEqual(BARS[0]![0]);
  });
});

describe("swing", () => {
  const beat = 60 / 85;

  it("16th (MPC) swing moves only the e and a, by a beat × (swing − 0.5) × 0.5", () => {
    const swing = 0.62;
    for (let s = 0; s < 16; s += 2) expect(stepSeconds(s, 85, swing, "16th")).toBeCloseTo((s * beat) / 4, 9);
    for (let s = 1; s < 16; s += 2) expect(stepSeconds(s, 85, swing, "16th")).toBeCloseTo((s * beat) / 4 + beat * (swing - 0.5) * 0.5, 9);
  });

  it("8th swing is the band's old swing: the & lands at the swing of the beat", () => {
    for (let s = 0; s < 16; s++) expect(stepSeconds(s, 85, 0.64, "8th")).toBeCloseTo(stepToSeconds(s, 85, 0.64), 9);
    expect(stepSeconds(2, 85, 0.64, "8th")).toBeCloseTo(0.64 * beat, 9);
  });

  it("at 0.5 both styles are straight sixteenths", () => {
    for (let s = 0; s < 16; s++) {
      expect(stepSeconds(s, 85, 0.5, "16th")).toBeCloseTo((s * beat) / 4, 9);
      expect(stepSeconds(s, 85, 0.5, "8th")).toBeCloseTo((s * beat) / 4, 9);
    }
  });

  it("the eighth-note parts (the Lead) stay straight under 16th swing and swing with 8th", () => {
    expect(eighthSwing(0.64, "16th")).toBe(0.5);
    expect(eighthSwing(0.64, "8th")).toBe(0.64);
  });

  it("at the room's default swing each Groove plays its own; moving the room's moves them all, within 0.5–0.7", () => {
    const centre = swingRatio(EXPRESSION_DEFAULTS.swing);
    for (const x of GROOVES) expect(grooveSwing(x, centre)).toBeCloseTo(x.swing, 9);
    expect(grooveSwing(g("G2"), centre + 0.04)).toBeCloseTo(0.64, 9);
    expect(grooveSwing(g("G4"), 0.9)).toBe(0.7);
    expect(grooveSwing(g("G0"), 0.3)).toBe(0.5);
  });
});

describe("the drums read the Groove", () => {
  it("kick, snare and hats on the Groove's steps, bar by bar", () => {
    for (const x of GROOVES) {
      x.bars.forEach((bar, i) => {
        const hits = grooveDrums(x, i, { ...plainDrums, rng: createRng(1) });
        expect(at(hits, "kick"), x.id).toEqual(steps(bar.kick));
        expect(at(hits, "snare"), x.id).toEqual(steps(bar.snare));
        expect(
          [...at(hits, "hat"), ...at(hits, "openhat")].sort((a, b) => a - b),
          x.id,
        ).toEqual(steps(bar.hat));
      });
    }
  });

  it("the backbeat snare sits the Groove's lazy offset late; ghosts don't", () => {
    const hits = grooveDrums(g("G4"), 1, { ...plainDrums, rng: createRng(2) }).filter((h) => h.voice === "snare");
    expect(hits.find((h) => h.step === 4)!.lateMs).toBe(65);
    expect(hits.find((h) => h.step === 12)!.lateMs).toBe(65);
    expect(hits.find((h) => h.step === 15)!.lateMs ?? 0).toBe(0);
    expect(hits.find((h) => h.step === 15)!.velocity).toBeLessThan(hits.find((h) => h.step === 4)!.velocity * 0.5);
  });

  it("from nothing, the snare joins after a few bars; after a Segue it plays from the top", () => {
    const cold = (bar: number) => at(grooveDrums(g("G2"), bar, { ...plainDrums, built: false, rng: createRng(3) }), "snare");
    expect(cold(0)).toEqual([]);
    expect(cold(SNARE_ENTRY_BAR)).toEqual([4, 7, 12]);
    expect(at(grooveDrums(g("G2"), 0, { ...plainDrums, rng: createRng(3) }), "snare")).toEqual([4, 7, 12]);
  });

  it("before the ending it thins: no open hat, no ghosts", () => {
    const hits = grooveDrums(g("G2"), 1, { ...plainDrums, settle: true, rng: createRng(4) });
    expect(at(hits, "openhat")).toEqual([]);
    expect(at(hits, "snare")).toEqual([4, 12]);
  });

  it("Busy-ness thins the hats to the beats when low, and adds soft sixteenths when high", () => {
    expect(at(grooveDrums(g("G1"), 0, { ...plainDrums, density: 0.1, rng: createRng(5) }), "hat")).toEqual([0, 4, 8, 12]);
    let extra = 0;
    for (let seed = 1; seed <= 20; seed++)
      extra += at(grooveDrums(g("G1"), 0, { ...plainDrums, density: 1, rng: createRng(seed) }), "hat").filter((s) => s % 2 === 1).length;
    expect(extra).toBeGreaterThan(20);
  });

  it("a fill rewrites only the end of the bar", () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const normal = grooveDrums(g("G3"), 0, { ...plainDrums, rng: createRng(seed) });
      const fill = grooveDrums(g("G3"), 0, { ...plainDrums, fill: true, rng: createRng(seed) });
      const head = (hits: BeatHit[]) =>
        hits
          .filter((h) => h.step < 12)
          .map((h) => `${h.voice}@${h.step}`)
          .sort();
      expect(head(fill)).toEqual(head(normal));
    }
  });
});

describe("the keys read the Groove", () => {
  it("stab on the Groove's keys steps", () => {
    const k = grooveKeys(BARS[0]!, BARS[1]!, KEY, null, g("G3"), 0, { ...plainKeys, rng: createRng(1) });
    expect(k.events.map((e) => e.step)).toEqual([0, 6, 14]);
    const g0 = grooveKeys(BARS[0]!, BARS[1]!, KEY, null, g("G0"), 0, { ...plainKeys, rng: createRng(1) });
    expect(g0.events.map((e) => e.step)).toEqual([0, 8]);
  });

  it("a push on the & of 4 plays the next bar's chord early, and the next bar skips its downbeat", () => {
    // G2's second bar is only a push on step 14.
    const push = grooveKeys(BARS[1]!, BARS[2]!, KEY, null, g("G2"), 1, { ...plainKeys, rng: createRng(2) });
    expect(push.pushes).toBe(true);
    const e = push.events.find((x) => x.step === 14)!;
    expect(new Set(e.notes.map((n) => n % 12))).toEqual(new Set(voicingPitchClasses(BARS[2]![0]!, KEY)));
    const after = grooveKeys(BARS[2]!, BARS[3]!, KEY, push.lastVoicing, g("G2"), 2, {
      ...plainKeys,
      pushedIn: push.pushes,
      rng: createRng(3),
    });
    expect(after.events.map((x) => x.step)).toEqual([6]);
    const unpushed = grooveKeys(BARS[2]!, BARS[3]!, KEY, null, g("G2"), 2, { ...plainKeys, rng: createRng(3) });
    expect(unpushed.events.map((x) => x.step)).toEqual([0, 6]);
    expect(unpushed.pushes).toBe(false);
  });

  it("a chord change mid-bar always sounds, with a soft stab where no hit lands", () => {
    // G2's first bar hits 1 and the & of 2; the bar's second chord starts on 3.
    const k = grooveKeys(BARS[3]!, BARS[0]!, KEY, null, g("G2"), 0, { ...plainKeys, rng: createRng(4) });
    expect(k.events.map((e) => e.step)).toEqual([0, 6, 8]);
    expect(new Set(k.events[2]!.notes.map((n) => n % 12))).toEqual(new Set(voicingPitchClasses(BARS[3]![1]!, KEY)));
  });

  it("softer under the Lead, shells when hushed, fuller when cooking", () => {
    const vel = (leadBusy: boolean) =>
      grooveKeys(BARS[0]!, BARS[1]!, KEY, null, g("G0"), 0, { ...plainKeys, leadBusy, rng: createRng(5) }).events[0]!.velocity;
    expect(vel(true)).toBeLessThan(vel(false));
    for (let seed = 1; seed <= 20; seed++) {
      const hushed = grooveKeys(BARS[0]!, BARS[1]!, KEY, null, g("G1"), 0, { ...plainKeys, energy: 0.1, rng: createRng(seed) }).events;
      const cooking = grooveKeys(BARS[0]!, BARS[1]!, KEY, null, g("G1"), 0, { ...plainKeys, energy: 0.9, rng: createRng(seed) }).events;
      expect(Math.max(...hushed.map((e) => e.notes.length))).toBeLessThanOrEqual(2);
      expect(Math.max(...cooking.map((e) => e.notes.length))).toBeGreaterThan(4);
    }
  });

  it("top-voice fills when the Lead rests, where the bar has room, come less often towards focus", () => {
    const fills = (fillScale: number) => {
      let n = 0;
      for (let seed = 1; seed <= 200; seed++) {
        const ev = grooveKeys(BARS[0]!, BARS[1]!, KEY, null, g("G0"), 0, { ...plainKeys, fillScale, rng: createRng(seed) }).events;
        if (ev.some((e) => e.notes.length === 1)) n++;
      }
      return n;
    };
    expect(fills(0.5)).toBeLessThan(fills(1) * 0.75);
    expect(fills(0)).toBe(0);
  });
});

describe("the bass reads the Groove", () => {
  it("lands with the kick when the Groove gives it no row, and on its own row when it does", () => {
    for (const x of GROOVES) {
      x.bars.forEach((bar, i) => {
        const ev = grooveBass(BARS[0]!, BARS[1]!, KEY, x, i, { ...plainBass, rng: createRng(6) });
        expect(
          ev.map((e) => e.step),
          x.id,
        ).toEqual(steps(bar.bass ?? bar.kick));
      });
    }
  });

  it("plays roots, the fifth on the bar's third hit", () => {
    // G3's bass: 1, the & of 2, the e of 3.
    const ev = grooveBass(BARS[0]!, BARS[1]!, KEY, g("G3"), 0, { ...plainBass, rng: createRng(7) });
    const root = bassPitch(chordRootPc(BARS[0]![0]!, KEY));
    expect(ev.map((e) => e.notes[0])).toEqual([root, root, root + 7]);
  });

  it("from step 13 it lands on the next bar's root, arriving with the keys' push", () => {
    // G2's second bar: 1, the & of 3, the e of 4.
    const ev = grooveBass(BARS[1]!, BARS[2]!, KEY, g("G2"), 1, { ...plainBass, rng: createRng(8) });
    expect(ev.map((e) => e.step)).toEqual([0, 10, 13]);
    expect(ev[2]!.notes[0]).toBe(bassPitch(chordRootPc(BARS[2]![0]!, KEY)));
  });

  it("takes the second chord's root once a two-chord bar changes", () => {
    const ev = grooveBass(BARS[3]!, BARS[0]!, KEY, g("G1"), 0, { ...plainBass, rng: createRng(9) });
    expect(ev.map((e) => e.notes[0])).toEqual([bassPitch(chordRootPc(BARS[3]![0]!, KEY)), bassPitch(chordRootPc(BARS[3]![1]!, KEY))]);
  });

  it("stays in the bass's range in every Groove", () => {
    for (const x of GROOVES) {
      for (let i = 0; i < 8; i++) {
        for (const e of grooveBass(BARS[i % 4]!, BARS[(i + 1) % 4]!, KEY, x, i, { density: 1, energy: 0.9, rng: createRng(i) })) {
          expect(e.notes[0]).toBeGreaterThanOrEqual(32);
          expect(e.notes[0]).toBeLessThanOrEqual(52);
        }
      }
    }
  });

  it("holds each note to the next when hushed", () => {
    const ev = grooveBass(BARS[0]!, BARS[1]!, KEY, g("G0"), 0, { density: 0.5, energy: 0.1, rng: createRng(10) });
    expect(ev.map((e) => e.steps)).toEqual([7.5, 7.5]);
  });
});
