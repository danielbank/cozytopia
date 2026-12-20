import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The engine driven bar by bar without audio: Tone is a stub that records the
 * transport's bar loop and the Draw callbacks, so a test plays bars by hand and
 * decides when the listener "hears" them (the Draw time).
 */
const fake = vi.hoisted(() => {
  const node = (): unknown =>
    new Proxy(function stub() {}, {
      get: (_t, k) => (k === "then" ? undefined : k === "value" ? 1 : k === Symbol.toPrimitive ? () => 0 : node()),
      apply: () => node(),
      construct: () => node() as object,
      set: () => true,
    });
  const state = {
    loop: null as ((time: number) => void) | null,
    draws: [] as (() => void)[],
    time: 0,
  };
  const transport = {
    bpm: {
      value: 85,
      getValueAtTime: () => transport.bpm.value,
      rampTo: (v: number) => void (transport.bpm.value = v),
      cancelScheduledValues: () => {},
    },
    timeSignature: 4,
    state: "stopped",
    position: 0,
    scheduleRepeat: (cb: (time: number) => void) => ((state.loop = cb), 1),
    start: () => void (transport.state = "started"),
    stop: () => void (transport.state = "stopped"),
    pause: () => {},
    clear: () => {},
  };
  return { node, state, transport };
});

vi.mock("tone", () => {
  const { node, state, transport } = fake;
  const ctor = function () {
    return node();
  };
  return {
    Gain: ctor,
    Filter: ctor,
    Chebyshev: ctor,
    Vibrato: ctor,
    LFO: ctor,
    Limiter: ctor,
    Compressor: ctor,
    Reverb: ctor,
    Channel: ctor,
    Distortion: ctor,
    BitCrusher: ctor,
    Frequency: () => ({ toNote: () => "C4" }),
    gainToDb: (g: number) => 20 * Math.log10(g),
    dbToGain: (db: number) => 10 ** (db / 20),
    getTransport: () => transport,
    getDraw: () => ({ schedule: (cb: () => void) => void state.draws.push(cb) }),
    start: async () => {},
  };
});
vi.mock("./voices", async (orig) => {
  const voice = () => ({ play: () => {}, output: { connect: () => {} }, ready: () => true, dispose: () => {} });
  return {
    ...(await orig<object>()),
    createKeys: voice,
    createLead: voice,
    createBass: voice,
    createDrumKit: () => ({ play: () => {}, dispose: () => {} }),
  };
});
vi.mock("./jam", () => ({
  createJam: () => ({
    play: () => {},
    set: () => {},
    settings: () => ({}),
    ready: () => true,
    hush: () => {},
    output: { connect: () => {} },
    dispose: () => {},
  }),
}));
vi.mock("./beds", async (orig) => ({
  ...(await orig<object>()),
  createBed: () => ({ setLevel: () => {}, start: () => {}, stop: () => {}, status: () => "idle", onStatus: () => {}, dispose: () => {} }),
}));
const fills = vi.hoisted(() => [] as number[]);
vi.mock("./expression", async (orig) => {
  const actual = await orig<typeof import("./expression")>();
  return {
    ...actual,
    drumFill: (count: number, ...rest: [boolean, number, number]) => (fills.push(count), actual.drumFill(count, ...rest)),
  };
});

import { createTrackEngine, type SongPick, type SongSource, type TrackEngine } from "./engine";
import { songSheet, type SongSheet } from "./sheet";
import { createRng } from "./rng";
import { randomMotif } from "./motif";
import { planSong } from "./sections";
import { getStandard } from "./standards";

/** Play one bar; `hear` runs its Draw callbacks (the listener hears it). */
const bar = (hear = true) => {
  fake.state.loop!(fake.state.time++);
  if (hear) flush();
};
const flush = () => fake.state.draws.splice(0).forEach((cb) => cb());
const sheetOf = (standard: string, tempo: number, title: string): SongSheet => ({
  ...songSheet(standard, { bpm: tempo, swing: 0.6, swingStyle: "8th", bounce: 1 }, randomMotif(createRng(7)), createRng(7)),
  tempo,
  title,
});

let engine: TrackEngine;
beforeEach(async () => {
  fake.state.draws = [];
  fills.length = 0;
  engine = createTrackEngine({ standard: "autumn-leaves" });
  await engine.start();
});

describe("the Song the listener hears", () => {
  it("like and pin act on the sounding Song until the next one is heard, not a lookahead early", () => {
    bar();
    const before = engine.getState().seed;
    const { chart, chartVamp } = engine.getState();
    const pinnable = chart.find((b) => b.options.some((o) => o.kind !== b.choice))!;
    const choice = pinnable.options.find((o) => o.kind !== pinnable.choice)!.kind;
    engine.next();
    bar(); // the skip's ending bar
    bar(false); // the next Song is scheduled, not yet heard
    expect(engine.playingSong().seed).toBe(before);
    engine.pin(chartVamp, pinnable.bar, choice);
    expect(engine.playingSong().pins).toEqual({ [`${chartVamp}:${pinnable.bar}`]: choice });
    flush();
    expect(engine.playingSong().pins).toBeUndefined();
    expect(engine.playingSong().seed).not.toBe(before);
    expect(engine.playingSong().seed).toBe(engine.getState().seed);
  });
});

describe("a Liked Song keeps its exact sheet", () => {
  it("queued, then playing, it ignores the room's tempo, swing and Bounce moving", () => {
    const record = { sheet: sheetOf("blue-bossa", 78, "Liked one"), seed: 1234, focus: 0.5, colour: 0.4 };
    engine.cueSong({ replay: record });
    engine.setVibe({ bpm: 70, bounce: 3 });
    bar(); // the skip's ending
    engine.setVibe({ bpm: 90, swing: 0.66 });
    bar();
    expect(engine.playingSong().sheet).toEqual(record.sheet);
    engine.setVibe({ bpm: 75 });
    expect(engine.playingSong().sheet).toEqual(record.sheet);
    expect(engine.getState().bpm).toBe(78);
  });
});

describe("Up next", () => {
  it("names a Song cued by hand while the band is still playing this one", () => {
    engine.cue("blue-bossa");
    expect(engine.getState().upNext?.title).toBeTruthy();
    expect(engine.getState().upNext?.id).toBe("blue-bossa");
    engine.cueSong({ replay: { sheet: sheetOf("solar", 80, "Liked two"), seed: 9, focus: 0.5, colour: 0.4 } });
    expect(engine.getState().upNext).toMatchObject({ id: "solar", title: "Liked two", tempo: 80, liked: true });
  });
});

describe("a pick taken from the Setlist", () => {
  const sourced = () => {
    const given: SongPick[] = [];
    const pick: SongPick = { sheet: sheetOf("solar", 80, "From the Setlist") };
    const source: SongSource = Object.assign(() => pick, { giveBack: (p: SongPick) => void given.push(p) });
    engine.setSongSource(source);
    engine.moment("end");
    bar(); // the ending's first bar takes the pick
    return { given, pick };
  };
  it("is given back when a cue takes its place", () => {
    const { given, pick } = sourced();
    engine.cue("blue-bossa");
    expect(given).toEqual([pick]);
  });
  it("is given back when a Liked Song is cued over it", () => {
    const { given, pick } = sourced();
    engine.cueSong({ replay: { sheet: sheetOf("blue-bossa", 80, "Liked"), seed: 3, focus: 0.5, colour: 0.4 } });
    expect(given).toEqual([pick]);
  });
  it("is given back when the radio stops", () => {
    const { given, pick } = sourced();
    engine.stop();
    expect(given).toEqual([pick]);
  });
});

describe("drum fills", () => {
  it("fall on the phrase ends of each Section (its 4th and 8th bars), counted from the Section's top, even after a two-bar Intro", () => {
    // A Song whose plan is the short one: a two-bar Intro.
    const sheet = sheetOf("autumn-leaves", 84, "Short");
    let seed = 1;
    while (planSong(getStandard("autumn-leaves")!, sheet, seed, 0.5, 0.4).plan !== "short") seed++;
    engine.setVibe({ focus: 0 });
    engine.cueSong({ replay: { sheet, seed, focus: 0.5, colour: 0.4 } });
    bar(); // the skip's ending
    fills.length = 0;
    const seen: string[] = [];
    for (let i = 0; i < 18; i++) {
      const n = fills.length;
      bar();
      const s = engine.getState();
      if (fills.length > n) seen.push(`${s.sections[s.section]?.label}.${s.bar}:${(fills.at(-1)! + 1) % 4 === 0 ? "phrase end" : "-"}`);
    }
    expect(
      seen.filter((x) => x.endsWith("phrase end")).every((x) => /\.(4|8):/.test(x)),
      seen.join(" "),
    ).toBe(true);
    expect(
      seen.some((x) => /^A\.4:phrase end/.test(x)),
      seen.join(" "),
    ).toBe(true);
  });
});
