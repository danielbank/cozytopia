import { describe, expect, it } from "vitest";
import { ENDING_BARS, SEGUE_BARS, createSong, type BarPlan } from "./song";

/** Step a song `n` bars and return what each bar played. */
const run = (song: ReturnType<typeof createSong>, n: number, stay = false): BarPlan[] =>
  Array.from({ length: n }, () => song.step(stay));
const kinds = (plans: BarPlan[]) =>
  plans.map((p) => (p.kind === "tune" ? `${p.chorus}.${p.bar}` : p.kind === "ending" ? `end${p.step}` : p.kind === "segue" ? "segue" : p.segue ? "done→" : "done"));

describe("a song on the radio", () => {
  it("plays its choruses, then Segues: one bridge bar, and the band carries on into the next", () => {
    const song = createSong(4, 2);
    expect(kinds(run(song, 8 + SEGUE_BARS + 1))).toEqual([
      "0.0", "0.1", "0.2", "0.3", "1.0", "1.1", "1.2", "1.3", "segue", "done→",
    ]);
  });

  it("asked to move on during the bridge bar, it still carries on", () => {
    const song = createSong(4, 1);
    run(song, 4 + SEGUE_BARS);
    song.wrapUp();
    expect(kinds(run(song, 1))).toEqual(["done→"]);
  });

  it("with 'stay on this song', keeps going round", () => {
    const song = createSong(4, 1);
    const plans = run(song, 12, true);
    expect(plans.every((p) => p.kind === "tune")).toBe(true);
    expect(kinds(plans).slice(-1)).toEqual(["2.3"]);
  });

  it("'next song' finishes the phrase, then ends", () => {
    const song = createSong(16, 3);
    run(song, 5); // into the second phrase (bar 4 played)
    song.wrapUp();
    expect(kinds(run(song, 3 + ENDING_BARS + 1))).toEqual(["0.5", "0.6", "0.7", "end0", "end1", "done"]);
  });

  it("'next song' still ends while staying on the song", () => {
    const song = createSong(8, 1);
    run(song, 4, true);
    song.wrapUp();
    expect(kinds(run(song, ENDING_BARS + 1, true))).toEqual(["end0", "end1", "done"]);
  });

  it("a wrap-up can be taken back before the ending starts", () => {
    const song = createSong(16, 3);
    run(song, 2);
    song.wrapUp();
    song.unwrap();
    expect(run(song, 6).every((p) => p.kind === "tune")).toBe(true);
  });

  it("knows how far through the song it is, for the intensity arc", () => {
    const song = createSong(4, 2);
    const progress = run(song, 8).map((p) => (p.kind === "tune" ? p.progress : -1));
    expect(progress[0]).toBe(0);
    expect(progress[4]).toBe(0.5);
    expect(progress[7]).toBe(7 / 8);
  });
});

describe("band moments", () => {
  const tunes = (plans: BarPlan[]) => plans.filter((p): p is Extract<BarPlan, { kind: "tune" }> => p.kind === "tune");

  it("a solo starts at the next phrase, stretches out for a chorus, then the band goes back to normal", () => {
    const song = createSong(16, 4);
    run(song, 2);
    song.moment("solo");
    const plans = tunes(run(song, 2 + 16 + 4));
    expect(plans.slice(0, 2).every((p) => !p.solo)).toBe(true);
    expect(plans[2]).toMatchObject({ bar: 4, solo: true, soloStarts: true });
    expect(plans.slice(2, 18).every((p) => p.solo)).toBe(true);
    expect(plans.slice(3, 18).some((p) => p.soloStarts)).toBe(false);
    expect(plans.slice(18).every((p) => !p.solo)).toBe(true);
  });

  it("keys only: the others rest for eight bars from the next phrase, then come back", () => {
    const song = createSong(16, 4);
    run(song, 1);
    song.moment("keys-only");
    const plans = tunes(run(song, 3 + 8 + 4));
    expect(plans.slice(0, 3).every((p) => !p.keysOnly)).toBe(true);
    expect(plans.slice(3, 11).every((p) => p.keysOnly)).toBe(true);
    expect(plans.slice(11).every((p) => !p.keysOnly)).toBe(true);
  });

  it("a song doesn't end in the middle of a solo: the Segue waits for it", () => {
    const song = createSong(8, 1);
    run(song, 4);
    song.moment("solo"); // a chorus from bar 4: on past the song's end, into a second time round
    const plans = run(song, 8 + SEGUE_BARS);
    expect(kinds(plans).slice(-SEGUE_BARS)).toEqual(["segue"]);
    expect(tunes(plans).filter((p) => p.solo)).toHaveLength(8);
  });

  it("a new moment takes over from the one playing", () => {
    const song = createSong(16, 4);
    song.moment("solo");
    run(song, 4);
    song.moment("keys-only");
    const [next] = tunes(run(song, 1));
    expect(next).toMatchObject({ bar: 4, keysOnly: true, solo: false });
  });

  it("'end gently' finishes the phrase and ends", () => {
    const song = createSong(16, 4);
    run(song, 6);
    song.moment("end");
    expect(kinds(run(song, 2 + ENDING_BARS + 1))).toEqual(["0.6", "0.7", "end0", "end1", "done"]);
  });
});
