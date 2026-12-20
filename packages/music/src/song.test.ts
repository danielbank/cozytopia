import { describe, expect, it } from "vitest";
import { ENDING_BARS, SEGUE_BARS, SKIP_ENDING_BARS, createSong, type BarPlan } from "./song";
import { SECTION_PLANS, layoutSections, type PlanName } from "./arrangement";

const songOf = (plan: PlanName) => createSong(layoutSections(SECTION_PLANS[plan], 2));
/** Step a song `n` bars and return what each bar played. */
const run = (song: ReturnType<typeof createSong>, n: number, stay = false): BarPlan[] => Array.from({ length: n }, () => song.step(stay));
const label = (p: BarPlan) =>
  p.kind === "tune"
    ? `${p.name}.${p.bar}`
    : p.kind === "ending"
      ? `end${p.step}`
      : p.kind === "segue"
        ? "segue"
        : p.segue
          ? "done→"
          : "done";
const kinds = (plans: BarPlan[]) => plans.map(label);
type Tune = Extract<BarPlan, { kind: "tune" }>;
const tunes = (plans: BarPlan[]) => plans.filter((p): p is Tune => p.kind === "tune");

describe("a song on the radio", () => {
  it("plays its Sections in order; the Outro's last bar is the Segue's bridge bar, and the band carries on", () => {
    const plans = run(songOf("standard"), 32 + 1);
    const names = tunes(plans).map((p) => p.name);
    expect(names.filter((n) => n === "intro")).toHaveLength(4);
    expect(names.filter((n) => n === "A")).toHaveLength(8);
    expect(names.filter((n) => n === "B")).toHaveLength(8);
    expect(names.filter((n) => n === "A2")).toHaveLength(8);
    expect(names.filter((n) => n === "outro")).toHaveLength(4 - SEGUE_BARS);
    expect(kinds(plans).slice(-3)).toEqual(["outro.2", "segue", "done→"]);
  });

  it("counts Song bars through the plan", () => {
    const plans = tunes(run(songOf("short"), 19));
    expect(plans.map((p) => p.songBar)).toEqual(Array.from({ length: 19 }, (_, i) => i));
    expect(plans[2]).toMatchObject({ name: "A", bar: 0, bars: 8, section: 1 });
  });

  it("asked to move on during the bridge bar, it still carries on", () => {
    const song = songOf("short");
    run(song, 20);
    song.wrapUp();
    expect(kinds(run(song, 1))).toEqual(["done→"]);
  });

  it("with 'stay on this song', goes round again from the first A instead of the Outro", () => {
    const plans = run(songOf("short"), 2 + 16 + 4, true);
    expect(plans.every((p) => p.kind === "tune")).toBe(true);
    expect(kinds(plans).slice(16, 22)).toEqual(["A2.6", "A2.7", "A.0", "A.1", "A.2", "A.3"]);
  });

  it("'next song' lands on the very next bar with a one-bar ending, wherever it's pressed", () => {
    const total = 32;
    for (let press = 0; press < total - SEGUE_BARS - 1; press++) {
      const song = songOf("standard");
      run(song, press);
      song.wrapUp(true);
      expect(kinds(run(song, SKIP_ENDING_BARS + 1)), `pressed at bar ${press}`).toEqual(["end0", "done"]);
    }
  });

  it("'next song' still ends while staying on the song", () => {
    const song = songOf("standard");
    run(song, 8, true);
    song.wrapUp(true);
    expect(kinds(run(song, SKIP_ENDING_BARS + 1, true))).toEqual(["end0", "done"]);
  });

  it("a wrap-up can be taken back before the ending starts", () => {
    const song = songOf("standard");
    run(song, 2);
    song.wrapUp();
    song.unwrap();
    expect(run(song, 6).every((p) => p.kind === "tune")).toBe(true);
  });
});

describe("band moments", () => {
  it("a solo asked in B starts on the next bar and runs to the end of the B", () => {
    const song = songOf("standard");
    run(song, 4 + 8 + 2); // B.1 just played
    song.moment("solo");
    const plans = tunes(run(song, 6 + 8));
    expect(plans.slice(0, 6).every((p) => p.name === "B" && p.solo && p.soloSpan === "section")).toBe(true);
    expect(plans.slice(6).every((p) => !p.solo)).toBe(true);
  });

  it("a solo asked in an A takes that A's next answer bars; the Hook still plays on time", () => {
    const song = songOf("short");
    run(song, 2 + 3); // A.2 just played
    song.moment("solo");
    const a = tunes(run(song, 5)).map((p) => `${p.name}.${p.bar}:${p.solo ? "solo" : "-"}`);
    expect(a).toEqual(["A.3:solo", "A.4:-", "A.5:-", "A.6:solo", "A.7:solo"]);
  });

  it("a solo is heard within three bars wherever it's asked in A, B or A′", () => {
    for (const plan of ["standard", "short", "long"] as PlanName[]) {
      const sections = layoutSections(SECTION_PLANS[plan], 2);
      const outroAt = sections.find((s) => s.name === "outro")!.start;
      for (let press = sections[1]!.start; press < outroAt - 3; press++) {
        const song = songOf(plan);
        run(song, press);
        song.moment("solo");
        const firstSolo = run(song, 4).findIndex((p) => p.kind === "tune" && p.solo);
        expect(firstSolo, `${plan}, pressed at bar ${press}`).toBeGreaterThanOrEqual(0);
        expect(firstSolo).toBeLessThan(3);
      }
    }
  });

  it("there's a slot for a solo until the Outro; staying on the song brings one back", () => {
    const song = songOf("long");
    expect(song.soloSlot(false)).toBe(true);
    run(song, 4 + 8 + 8 + 8 + 4 + 1); // into the last A′
    expect(song.soloSlot(false)).toBe(true);
    run(song, 7); // into the Outro
    expect(song.soloSlot(false)).toBe(false);
    expect(song.soloSlot(true)).toBe(true);
  });

  it("keys only: the others rest for eight bars from the next bar, then come back", () => {
    const song = songOf("standard");
    run(song, 5);
    song.moment("keys-only");
    const plans = tunes(run(song, 8 + 4));
    expect(plans.slice(0, 8).every((p) => p.keysOnly)).toBe(true);
    expect(plans.slice(8).every((p) => !p.keysOnly)).toBe(true);
  });

  it("'end gently' starts its full two-bar ending on the next bar", () => {
    const song = songOf("standard");
    run(song, 4 + 5);
    song.moment("end");
    expect(kinds(run(song, ENDING_BARS + 1))).toEqual(["end0", "end1", "done"]);
  });
});

describe("moments meeting each other and the Song's end", () => {
  it("a solo asked during keys only ends keys only, and the solo is heard", () => {
    const song = songOf("standard");
    run(song, 4 + 8); // next up: B.0
    song.moment("keys-only");
    run(song, 2);
    song.moment("solo");
    const plans = tunes(run(song, 6));
    expect(plans.every((p) => p.name === "B" && p.solo && !p.keysOnly)).toBe(true);
  });

  it("the solo slot agrees exactly with where a pending solo lands, bar by bar", () => {
    for (const plan of ["standard", "short", "long"] as PlanName[]) {
      const total = layoutSections(SECTION_PLANS[plan], 2).reduce((n, s) => n + s.bars, 0);
      for (let press = 0; press < total; press++) {
        const song = songOf(plan);
        run(song, press);
        const slot = song.soloSlot(false);
        song.moment("solo");
        const heard = run(song, total).some((p) => p.kind === "tune" && p.solo);
        expect(slot, `${plan}, asked before bar ${press}`).toBe(heard);
      }
    }
  });

  it("keys only running at the Outro's bridge bar lets the Outro go round until it's over, then Segues", () => {
    const song = createSong(layoutSections(SECTION_PLANS.standard, 2));
    run(song, 4 + 8 + 8 + 8); // next up: outro.0
    song.moment("keys-only");
    const plans = run(song, 8 + 3);
    expect(plans.slice(0, 8).every((p) => p.kind === "tune" && p.name === "outro" && p.keysOnly)).toBe(true);
    expect(kinds(plans.slice(8))).toEqual(["segue", "done→", "done→"]);
  });
});
