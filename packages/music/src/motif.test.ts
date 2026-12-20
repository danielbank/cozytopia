import { describe, expect, it } from "vitest";
import { INTERVALS, chordTones, guideTones, type Bar, type Quality } from "./chords";
import { hookEvents, isStrong, planLeadSection, randomMotif, refitLead, type LeadBar } from "./motif";
import { leadRole } from "./arrangement";
import { STANDARDS } from "./standards";
import { createRng } from "./rng";

const pc = (n: number) => ((n % 12) + 12) % 12;
const aRoles: LeadBar[] = Array.from({ length: 8 }, (_, b) => ({ role: leadRole({ name: "A", bars: 8 }, b) }));

describe("planLeadSection over any chord", () => {
  // The chords only bend pitches to fit; they never decide when the Lead plays.
  // So swapping one bar's chord must leave the same notes in that bar, with real pitches.
  const swapped = (bars: readonly Bar[], i: number, bar: Bar) => bars.map((b, j) => (j === i ? bar : b));

  it("plays the same rhythm, with real pitches, whatever chord a bar holds", () => {
    const qualities = Object.keys(INTERVALS) as Quality[];
    const misses: string[] = [];
    for (const s of STANDARDS) {
      const motif = randomMotif(createRng(7));
      const bars = s.vamps[0]!.bars.length === 8 ? s.vamps[0]!.bars : [...s.vamps[0]!.bars, ...s.vamps[0]!.bars];
      const plan = (b: readonly Bar[]) => planLeadSection(motif, b, aRoles, 0, "major", 0.5, createRng(3));
      const base = plan(bars);
      bars.forEach((_, i) => {
        for (const quality of qualities) {
          for (const bar of [
            [{ degree: 1, quality }],
            [
              { degree: 5, quality },
              { degree: 10, quality },
            ],
          ] as Bar[]) {
            const got = plan(swapped(bars, i, bar)).perBar[i]!;
            const wanted = base.perBar[i]!;
            const ok = got.length === wanted.length && got.every((e, k) => e.slot === wanted[k]!.slot && e.notes.every(Number.isFinite));
            if (!ok) misses.push(`${s.id} bar ${i + 1} ${bar.map((c) => c.quality).join("/")}`);
          }
        }
      });
    }
    expect(misses).toEqual([]);
  });
});

describe("the Hook", () => {
  it("is stated exactly as written: the same notes and rhythm every time, whatever the chords", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const motif = randomMotif(createRng(seed));
      const s = STANDARDS[seed % STANDARDS.length]!;
      const bars = [...s.bars.slice(0, 8)];
      const { perBar } = planLeadSection(motif, bars, aRoles, s.key, s.mood, 0.5, createRng(seed + 100));
      const [h1, h2] = hookEvents(motif, s.key, s.mood);
      // Bars 0–1 and 4–5: the Hook twice, identical.
      expect(perBar[0]).toEqual(h1);
      expect(perBar[1]).toEqual(h2);
      expect(perBar[4]).toEqual(h1);
      expect(perBar[5]).toEqual(h2);
      // Another plan of the same Song, other dice: the Hook doesn't move.
      const again = planLeadSection(motif, bars, aRoles, s.key, s.mood, 0.9, createRng(seed + 200), { talk: 1, roam: 1 });
      expect(again.perBar[0]).toEqual(h1);
      expect(again.perBar[5]).toEqual(h2);
    }
  });

  it("plays only its first bar to close the Outro, its last note ringing", () => {
    const motif = { degrees: [5, 3], durations: [2, 2] };
    const roles: LeadBar[] = [{ role: "free" }, { role: "free" }, { role: "hook-start" }, { role: null }];
    const bars: Bar[] = [0, 5, 0, 7].map((degree) => [{ degree, quality: "maj7" }]);
    const { perBar } = planLeadSection(motif, bars, roles, 0, "major", 0.5, createRng(1));
    expect(perBar[2]!.map((e) => e.notes[0])).toEqual(hookEvents(motif, 0, "major")[0].map((e) => e.notes[0]));
    expect(perBar[2]!.at(-1)!.length).toBeGreaterThan(5);
    expect(perBar[3]).toEqual([]);
  });
});

describe("the Lead never rests through a whole Section", () => {
  it("plays in every A, B and A′, however sparse", () => {
    const silent: string[] = [];
    for (const s of STANDARDS) {
      for (let seed = 1; seed <= 10; seed++) {
        const motif = randomMotif(createRng(seed));
        for (const name of ["A", "B", "A2"] as const) {
          for (const length of name === "B" ? [8, 4] : [8]) {
            const roles: LeadBar[] = Array.from({ length }, (_, b) => ({ role: leadRole({ name, bars: length }, b) }));
            const bars = Array.from(
              { length },
              (_, b) => s.vamps[name === "B" ? 1 : 0]!.bars[b % s.vamps[name === "B" ? 1 : 0]!.bars.length]!,
            );
            const { perBar } = planLeadSection(motif, bars, roles, s.key, s.mood, 0, createRng(seed), { talk: 0, roam: 0 });
            if (perBar.every((evs) => evs.length === 0)) silent.push(`${s.id} ${name}${length} seed ${seed}`);
          }
        }
      }
    }
    expect(silent).toEqual([]);
  });
});

describe("the Lead over a substituted bar", () => {
  it("lands its strong notes on the new chord's 3rd, 7th or root", () => {
    const bars: Bar[] = [
      [{ degree: 2, quality: "m7" }],
      [{ degree: 1, quality: "9" }], // a tritone sub for G7
      [{ degree: 0, quality: "maj7" }],
      [{ degree: 0, quality: "maj7" }],
    ];
    const roles: LeadBar[] = bars.map((_, i) => ({ role: "free", substituted: i === 1 }));
    for (let seed = 1; seed <= 40; seed++) {
      const { perBar } = planLeadSection(randomMotif(createRng(seed)), bars, roles, 0, "major", 0.6, createRng(seed));
      for (const e of perBar[1]!) if (isStrong(e.slot, e.length)) expect(guideTones(bars[1]![0]!, 0, true)).toContain(pc(e.notes[0]!));
    }
  });
});

describe("refitLead: the chords changed under a planned Section", () => {
  const bars = (q: "maj7" | "7"): Bar[] => [0, 5, 7, 0].map((degree) => [{ degree, quality: q }]);
  const free: LeadBar[] = bars("maj7").map(() => ({ role: "answer" }));

  it("keeps the rhythm, and moves strong notes onto the new chords only from the bar asked", () => {
    const motif = randomMotif(createRng(4));
    const before = bars("maj7");
    const plan = planLeadSection(motif, before, free, 0, "major", 0.6, createRng(9));
    const after: Bar[] = before.map((b) => [{ degree: (b[0]!.degree + 6) % 12, quality: "7" }]);
    const refit = refitLead(plan.perBar, after, 0, 2, free);
    expect(refit.slice(0, 2)).toEqual(plan.perBar.slice(0, 2));
    refit.forEach((events, i) => {
      expect(events.map((e) => e.slot)).toEqual(plan.perBar[i]!.map((e) => e.slot));
      if (i < 2) return;
      const tones = chordTones(after[i]![0]!, 0);
      for (const e of events) if (isStrong(e.slot, e.length)) expect(tones).toContain(pc(e.notes[0]!));
    });
  });

  it("leaves the Hook's bars as written", () => {
    const motif = randomMotif(createRng(5));
    const before = bars("maj7");
    const roles: LeadBar[] = [{ role: "hook" }, { role: "hook" }, { role: "answer" }, { role: "answer" }];
    const plan = planLeadSection(motif, before, roles, 0, "major", 0.6, createRng(9));
    const after: Bar[] = before.map((b) => [{ degree: (b[0]!.degree + 1) % 12, quality: "7" }]);
    const refit = refitLead(plan.perBar, after, 0, 0, roles);
    expect(refit.slice(0, 2)).toEqual(plan.perBar.slice(0, 2));
  });
});
