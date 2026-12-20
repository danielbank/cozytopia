import { describe, expect, it } from "vitest";
import { guideTones, parseChart, substituted, type Bar } from "./chords";
import { hookBar, hookVampBars, leadRole, vampBarAt } from "./arrangement";
import { hookEvents, isStrong, planLeadSection, randomMotif, refitLead } from "./motif";
import { swapsFor } from "./reharm";
import { createRng } from "./rng";
import {
  barOptions,
  distinctOptions,
  pinBar,
  planSong,
  readPins,
  recolourSong,
  replaySong,
  sectionBars,
  sectionBarsFrom,
  sectionChart,
  sectionLeadBars,
  sectionVamp,
  songRecord,
  type BarChoice,
  type SongPlan,
  type SongRecord,
} from "./sections";
import { songSheet } from "./sheet";
import { STANDARDS, type Standard } from "./standards";

const room = { bpm: 85, swing: 0.6, swingStyle: "16th" as const, bounce: 2 };
const songOf = (s: Standard, seed: number, colour = 1, focus = 0.5): SongPlan =>
  planSong(s, songSheet(s.id, room, randomMotif(createRng(seed)), createRng(seed)), seed, focus, colour);
const pc = (n: number) => ((n % 12) + 12) % 12;

describe("a Song's Sections as played", () => {
  it("B plays the second Vamp; A and A′ the main one", () => {
    for (const s of STANDARDS) {
      const p = songOf(s, 3);
      p.sections.forEach((sec, i) => {
        const { written } = sectionBars(p, i);
        const vamp = s.vamps[sec.name === "B" ? 1 : 0]!.bars;
        if (sec.name === "A" || sec.name === "A2" || sec.name === "B")
          written.forEach((bar, b) => expect(bar, `${s.id} ${sec.name} ${b}`).toEqual(vamp[b % vamp.length]));
      });
    }
  });

  it("never changes Vamp mid-Section", () => {
    for (const s of STANDARDS) {
      const p = songOf(s, 4);
      p.sections.forEach((sec, i) => {
        const vamp = s.vamps[sec.vamp]!.bars;
        for (const bar of sectionBars(p, i).written) expect(vamp, `${s.id} ${sec.name}`).toContainEqual(bar);
      });
    }
  });

  it("picks its Substitutions once and repeats them on every pass of a Vamp", () => {
    for (const s of STANDARDS.slice(0, 12)) {
      const p = songOf(s, 5);
      const passes = new Map<string, string>();
      p.sections.forEach((sec, i) => {
        const vampLen = p.vamps[sec.vamp]!.length;
        const { played } = sectionBars(p, i);
        played.forEach((bar, b) => {
          const vb = sec.name === "A" || sec.name === "A2" || sec.name === "B" ? b % vampLen : null;
          if (vb === null) return;
          const k = `${sec.vamp}:${vb}`;
          const seen = passes.get(k);
          if (seen) expect(JSON.stringify(bar), `${s.id} ${k}`).toBe(seen);
          else passes.set(k, JSON.stringify(bar));
        });
      });
    }
  });

  it("is the same Song from the same sheet and seed", () => {
    const s = STANDARDS[0]!;
    const a = songOf(s, 9);
    const b = songOf(s, 9);
    expect(a.vamps).toEqual(b.vamps);
    expect(a.sections).toEqual(b.sections);
  });

  it("never substitutes under the Hook, only colours it", () => {
    for (const s of STANDARDS) {
      for (let seed = 1; seed <= 6; seed++) {
        const p = songOf(s, seed, 1);
        p.sections.forEach((sec, i) => {
          const { played, written } = sectionBars(p, i);
          played.forEach((bar, b) => {
            if (hookBar(sec, b)) expect(substituted(bar, written[b]), `${s.id} ${sec.name} bar ${b}`).toBe(false);
          });
        });
      }
    }
  });

  it("lands the Lead's strong notes on every substituted bar's chord tones", () => {
    const misses: string[] = [];
    let subs = 0;
    for (const s of STANDARDS) {
      for (let seed = 1; seed <= 4; seed++) {
        const p = songOf(s, seed, 1);
        p.sections.forEach((sec, i) => {
          const { played } = sectionBars(p, i);
          const lead = sectionLeadBars(p, i, null);
          const { perBar } = planLeadSection(p.sheet.hook, played, lead, s.key, s.mood, 0.5, p.rng);
          perBar.forEach((events, b) => {
            if (!lead[b]!.substituted) return;
            subs++;
            const bar = played[b]!;
            for (const e of events) {
              if (!isStrong(e.slot, e.length)) continue;
              const chord = bar[Math.min(bar.length - 1, Math.floor((e.slot * bar.length) / 8))]!;
              if (!guideTones(chord, s.key, true).includes(pc(e.notes[0]!))) misses.push(`${s.id} ${sec.name} bar ${b} slot ${e.slot}`);
            }
          });
        });
      }
    }
    expect(subs).toBeGreaterThan(20);
    expect(misses).toEqual([]);
  });

  it("states the Hook the same in every A and A′ of the Song", () => {
    for (const s of STANDARDS.slice(0, 10)) {
      const p = songOf(s, 7, 0.8, 0);
      const [h1, h2] = hookEvents(p.sheet.hook, s.key, s.mood);
      p.sections.forEach((sec, i) => {
        if (sec.name !== "A" && sec.name !== "A2") return;
        const { perBar } = planLeadSection(p.sheet.hook, sectionBars(p, i).played, sectionLeadBars(p, i, null), s.key, s.mood, 0.5, p.rng);
        for (const b of [0, 4]) {
          expect(perBar[b]).toEqual(h1);
          expect(perBar[b + 1]).toEqual(h2);
        }
      });
    }
  });

  it("a Colour change re-picks the Substitutions, still none under the Hook", () => {
    const s = STANDARDS[3]!;
    const p = recolourSong(songOf(s, 2, 0), 1);
    p.sections.forEach((sec, i) => {
      const { played, written } = sectionBars(p, i);
      played.forEach((bar, b) => hookBar(sec, b) && expect(substituted(bar, written[b])).toBe(false));
    });
  });
});

describe("the Radio's chord strip", () => {
  it("shows the Section's Vamp (4–8 bars), with the Hook's bars marked in A and A′ only", () => {
    for (const s of STANDARDS.slice(0, 10)) {
      const p = songOf(s, 1);
      p.sections.forEach((sec, i) => {
        const chart = sectionChart(p, i, s.key);
        expect(chart.length).toBeGreaterThanOrEqual(4);
        expect(chart.length).toBeLessThanOrEqual(8);
        const hooked = chart.some((b) => b.hook);
        expect(hooked, sec.name).toBe(sec.name === "A" || sec.name === "A2" || sec.name === "outro");
        if (sec.name === "A") expect(chart[0]!.hook).toBe(true);
        if (sec.name === "A") expect(leadRole(sec, 2)).toBe("answer");
      });
    }
  });
});

describe("a Song played again from its record", () => {
  it("plays the same Sections and Substitutions as when it was kept", () => {
    for (const s of STANDARDS.slice(0, 12)) {
      const p = songOf(s, 21, 0.8, 0.3);
      // Kept as storage keeps it: as JSON text, read back.
      const stored = JSON.stringify(songRecord(p));
      const again = replaySong(s, JSON.parse(stored) as SongRecord);
      expect(again.plan).toBe(p.plan);
      expect(again.sections).toEqual(p.sections);
      expect(again.vamps).toEqual(p.vamps);
      expect(again.introHat).toBe(p.introHat);
      // The Lead's dice carry on the same way too.
      expect(again.rng()).toBe(p.rng());
    }
  });

  it("keeps the Substitutions it had after a Colour change mid-Song", () => {
    const s = STANDARDS[3]!;
    const p = recolourSong(recolourSong(songOf(s, 33, 0.2), 0.5), 1);
    const r = songRecord(p);
    expect(r.colour).toBe(0.2);
    expect(r.recolour).toBe(1);
    const again = replaySong(s, r);
    expect(again.vamps).toEqual(p.vamps);
    for (let i = 0; i < p.sections.length; i++) expect(sectionBars(again, i)).toEqual(sectionBars(p, i));
  });

  it("is played at the Focus and Colour it was kept at, whatever the room's now", () => {
    const s = STANDARDS[5]!;
    const p = songOf(s, 40, 1, 0.9);
    const again = replaySong(s, songRecord(p));
    expect(again.focus).toBe(0.9);
    expect(again.colour).toBe(1);
    expect(again.vamps).toEqual(p.vamps);
  });
});

describe("the structural swaps that fit a Vamp bar", () => {
  it("give any dominant its tritone and ii, the backdoor only into a major tonic, and other chords a lead-in", () => {
    const bars = parseChart("Dm7 | G7 | Cmaj7 | A7 |", 0);
    // Dm7 into G7: G7 is already its V, so no lead-in.
    expect(swapsFor(bars, 0)).toEqual([]);
    // Dm7 is already in front of G7: no ii; Cmaj7 is a major tonic: a backdoor.
    expect(swapsFor(bars, 1).map((s) => s.kind)).toEqual(["tritone", "backdoor"]);
    // Cmaj7 into A7: a lead-in, its second half the V of A (E9).
    expect(swapsFor(bars, 2)).toEqual([
      {
        kind: "leadin",
        bar: [
          { degree: 0, quality: "maj7" },
          { degree: 4, quality: "9" },
        ],
      },
    ]);
    // A7 resolves into Dm7 (the loop): a tritone and its ii, no backdoor into a minor chord.
    expect(swapsFor(bars, 3).map((s) => s.kind)).toEqual(["tritone", "two"]);
    // A dominant that doesn't resolve still takes a tritone and its ii (B♭7 into Cmaj7).
    expect(swapsFor(parseChart("A♭maj7 | B♭7 | Cmaj7 |", 0), 1).map((s) => s.kind)).toEqual(["tritone", "two"]);
    // A lead-in into a minor chord is a 7♭9.
    expect(swapsFor(parseChart("Cmaj7 | Am7 |", 0), 0)[0]!.bar[1]).toEqual({ degree: 4, quality: "7b9" });
    expect(swapsFor(parseChart("Dm7 G7 | Cmaj7 |", 0), 0)).toEqual([]);
  });
});

/** Every (Vamp, bar) of a Song that offers a structural swap. */
const swapBars = (p: SongPlan) =>
  p.written.flatMap((bars, v) => bars.map((_, b) => ({ v, b, opts: barOptions(p, v, b) }))).filter((x) => x.opts.length > 2);

describe("a Vamp bar's options", () => {
  it("drop an option that sounds the same as one before it, the band's pick first, but never the chosen one", () => {
    const [c, e] = [parseChart("Cmaj7 |", 0)[0]!, parseChart("Cmaj9 |", 0)[0]!];
    const same = [
      { kind: "written" as const, bar: c },
      { kind: "pick" as const, bar: c },
    ];
    expect(distinctOptions(same, "pick").map((o) => o.kind)).toEqual(["pick"]);
    expect(distinctOptions(same, "written").map((o) => o.kind)).toEqual(["written"]);
    const differ = [
      { kind: "written" as const, bar: c },
      { kind: "pick" as const, bar: e },
    ];
    expect(distinctOptions(differ, "pick").map((o) => o.kind)).toEqual(["written", "pick"]);
  });

  it("are as written, the band's pick, and the swaps that fit; never a swap under the Hook", () => {
    let swaps = 0;
    for (const s of STANDARDS) {
      const p = songOf(s, 11, 0.7);
      p.written.forEach((bars, v) => {
        const hook = v === 0 ? hookVampBars(bars.length) : new Set<number>();
        bars.forEach((bar, b) => {
          const opts = barOptions(p, v, b);
          expect(opts[0]).toEqual({ kind: "written", bar });
          expect(opts[1]).toEqual({ kind: "pick", bar: p.picks[v]![b] });
          const structural = opts.slice(2);
          if (hook.has(b)) expect(structural, `${s.id} ${v}:${b}`).toEqual([]);
          else expect(structural.map((o) => o.kind)).toEqual(swapsFor(bars, b).map((x) => x.kind));
          for (const o of structural) expect(substituted(o.bar, bar)).toBe(true);
          swaps += structural.length;
        });
      });
    }
    expect(swaps).toBeGreaterThan(20);
  });
});

describe("pinning a Vamp bar", () => {
  const s = STANDARDS.find((x) => swapBars(songOf(x, 1)).length > 0)!;
  const base = songOf(s, 12, 0.6);
  const { v, b, opts } = swapBars(base)[0]!;
  // A swap that sounds different from the band's pick, so hearing it is telling.
  const swap = opts.slice(2).find((o) => JSON.stringify(o.bar) !== JSON.stringify(base.vamps[v]![b]))!;

  it("pins, re-pins and unpins: the played Vamp follows", () => {
    const pinned = pinBar(base, v, b, swap.kind);
    expect(pinned.vamps[v]![b]).toEqual(swap.bar);
    expect(pinned.pins).toEqual({ [`${v}:${b}`]: swap.kind });
    // Only that bar changed.
    pinned.vamps.forEach((bars, w) => bars.forEach((bar, k) => (w !== v || k !== b) && expect(bar).toEqual(base.vamps[w]![k])));
    const rewritten = pinBar(pinned, v, b, "written");
    expect(rewritten.vamps[v]![b]).toEqual(base.written[v]![b]);
    const unpinned = pinBar(rewritten, v, b, "pick");
    expect(unpinned.pins).toEqual({});
    expect(unpinned.vamps).toEqual(base.vamps);
  });

  it("refuses a swap under the Hook, or one that doesn't fit", () => {
    const hookBar0 = [...hookVampBars(base.written[0]!.length)][0]!;
    for (const kind of ["tritone", "two", "backdoor"] as BarChoice[]) expect(pinBar(base, 0, hookBar0, kind)).toBe(base);
    expect(pinBar(base, 0, hookBar0, "written").vamps[0]![hookBar0]).toEqual(base.written[0]![hookBar0]);
    expect(pinBar(base, 0, 99, "written")).toBe(base);
  });

  it("lasts on every pass of that Vamp, in every Section that loops it", () => {
    const pinned = pinBar(base, v, b, swap.kind);
    let heard = 0;
    pinned.sections.forEach((sec, i) => {
      if (sectionVamp(pinned, i) !== v) return;
      sectionBars(pinned, i).played.forEach((bar, k) => {
        if (vampBarAt(sec, k, pinned.vamps[v]!.length) !== b) return;
        expect(bar).toEqual(swap.bar);
        heard++;
      });
    });
    expect(heard).toBeGreaterThanOrEqual(2);
    // A new Song starts with none.
    expect(songOf(s, 13, 0.6).pins).toEqual({});
  });

  it("never changes the bar already sounding; a later bar in the same pass takes it", () => {
    const i = pinned0Section();
    const len = base.vamps[v]!.length;
    const sec = base.sections[i]!;
    const current = sectionBars(base, i).played;
    // The band is on the pinned bar itself, and on the bar just before it.
    for (const at of [0, 1].map((d) => [...Array(sec.bars).keys()].find((k) => vampBarAt(sec, k, len) === b)! - d).filter((k) => k >= 0)) {
      const after = sectionBarsFrom(pinBar(base, v, b, swap.kind), i, current, at + 1);
      after.forEach((bar, k) => {
        if (k <= at) expect(bar).toEqual(current[k]);
        else if (vampBarAt(sec, k, len) === b) expect(bar).toEqual(swap.bar);
        else expect(bar).toEqual(current[k]);
      });
      if (vampBarAt(sec, at, len) !== b) expect(after[at + 1]).toEqual(swap.bar);
    }
  });
  const pinned0Section = () =>
    base.sections.findIndex((sec, i) => sectionVamp(base, i) === v && sec.name !== "intro" && sec.name !== "outro");

  it("keeps its pins through a Colour change; only the unpinned bars are picked again", () => {
    const pinned = pinBar(pinBar(base, v, b, swap.kind), 0, 0, "written");
    for (const colour of [0, 0.3, 1]) {
      const re = recolourSong(pinned, colour);
      expect(re.pins).toEqual(pinned.pins);
      expect(re.vamps[v]![b]).toEqual(swap.bar);
      expect(re.vamps[0]![0]).toEqual(base.written[0]![0]);
      const plain = recolourSong(base, colour);
      re.vamps.forEach((bars, w) =>
        bars.forEach((bar, k) => re.pins[`${w}:${k}`] === undefined && expect(bar).toEqual(plain.vamps[w]![k])),
      );
    }
  });

  it("shows on the chord strip: the pinned bar marked, its options named, the current one chosen", () => {
    const pinned = pinBar(base, v, b, swap.kind);
    const i = pinned0Section();
    const chart = sectionChart(pinned, i, s.key);
    expect(chart[b]!.pinned).toBe(true);
    expect(chart[b]!.choice).toBe(swap.kind);
    expect(chart[b]!.options.map((o) => o.kind)).toEqual(distinctOptions(opts, swap.kind).map((o) => o.kind));
    expect(chart.filter((x) => x.pinned)).toHaveLength(1);
    expect(sectionChart(base, i, s.key).every((x) => x.choice === "pick" && !x.pinned)).toBe(true);
    // Bars under the Hook offer only as written and the band's pick.
    if (v === 0) chart.forEach((x) => x.hookBar && expect(x.options.every((o) => o.kind === "written" || o.kind === "pick")).toBe(true));
  });

  it("refits the Lead's strong notes to the pinned bars", () => {
    const misses: string[] = [];
    let checked = 0;
    for (const st of STANDARDS) {
      const p0 = songOf(st, 5, 0.5);
      // Pin every bar that takes a swap to its first swap.
      const p = swapBars(p0).reduce((q, x) => pinBar(q, x.v, x.b, x.opts[2]!.kind), p0);
      p.sections.forEach((sec, i) => {
        const before = sectionBars(p0, i).played;
        const lead0 = sectionLeadBars(p0, i, null);
        const { perBar } = planLeadSection(p.sheet.hook, before, lead0, st.key, st.mood, 0.5, createRng(3));
        const played = sectionBarsFrom(p, i, before, 0);
        const lead = sectionLeadBars(p, i, null);
        const refit = refitLead(perBar, played, st.key, 0, lead);
        refit.forEach((events, k) => {
          const vb = vampBarAt(sec, k, p.vamps[sectionVamp(p, i)]!.length);
          if (p.pins[`${sectionVamp(p, i)}:${vb}`] === undefined || !lead[k]!.substituted) return;
          const bar: Bar = played[k]!;
          for (const e of events) {
            if (!isStrong(e.slot, e.length)) continue;
            checked++;
            const chord = bar[Math.min(bar.length - 1, Math.floor((e.slot * bar.length) / 8))]!;
            if (!guideTones(chord, st.key, true).includes(pc(e.notes[0]!))) misses.push(`${st.id} ${sec.name} bar ${k} slot ${e.slot}`);
          }
        });
      });
    }
    expect(checked).toBeGreaterThan(20);
    expect(misses).toEqual([]);
  });
});

describe("a Song with pins, played again from its record", () => {
  const s = STANDARDS.find((x) => swapBars(songOf(x, 1)).length > 0)!;

  it("keeps its pins, through JSON and a Colour change", () => {
    const base = songOf(s, 14, 0.4);
    const { v, b, opts } = swapBars(base)[0]!;
    const p = recolourSong(pinBar(pinBar(base, v, b, opts[2]!.kind), 0, 0, "written"), 0.9);
    // Kept as storage keeps it: as JSON text, read back.
    const stored = JSON.stringify(songRecord(p));
    const r = JSON.parse(stored) as SongRecord;
    expect(r.pins).toEqual(p.pins);
    const again = replaySong(s, r);
    expect(again.pins).toEqual(p.pins);
    expect(again.vamps).toEqual(p.vamps);
    for (let i = 0; i < p.sections.length; i++) expect(sectionBars(again, i)).toEqual(sectionBars(p, i));
  });

  it("an older record without pins plays as before, and a record with no pins carries none", () => {
    const p = songOf(s, 15, 0.4);
    expect(songRecord(p)).not.toHaveProperty("pins");
    const again = replaySong(s, { sheet: p.sheet, seed: p.seed, focus: p.focus, colour: p.colour });
    expect(again.pins).toEqual({});
    expect(again.vamps).toEqual(p.vamps);
  });

  it("drops pins that are unreadable or don't fit", () => {
    expect(readPins({ "0:1": "written", "0:2": "sideways", x: "written", "3:1": "tritone" })).toEqual({ "0:1": "written" });
    expect(readPins("pins")).toBeUndefined();
    const p = songOf(s, 16, 0.4);
    const hookBar0 = [...hookVampBars(p.written[0]!.length)][0]!;
    const again = replaySong(s, { ...songRecord(p), pins: { [`0:${hookBar0}`]: "tritone", "0:40": "written" } });
    expect(again.pins).toEqual({});
    expect(again.vamps).toEqual(p.vamps);
  });
});
