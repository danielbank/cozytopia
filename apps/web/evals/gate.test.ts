import { describe, expect, it } from "vitest";
import { comparePlanning, compareRooms, failKind, flagKind, type PlanningBaseline, type RoomsBaseline } from "./gate";
import { MOOD_FIT, readVerdict } from "./judges";

const rooms = (checks: RoomsBaseline["checks"], over: Partial<RoomsBaseline> = {}): RoomsBaseline => ({
  suite: "rooms",
  model: "m",
  reasoning: "",
  promptVersion: "abc1234-0123456789",
  date: "2026-12-15",
  cost: 0,
  runsPerCase: 3,
  judges: {},
  checks,
  ...over,
});

const planning = (students: PlanningBaseline["students"], over: Partial<PlanningBaseline> = {}): PlanningBaseline => ({
  suite: "planning",
  model: "m",
  reasoning: "low",
  promptVersion: "abc1234-0123456789",
  date: "2026-12-15",
  cost: 0,
  runsPerStudent: 1,
  judges: {},
  students,
  ...over,
});

describe("compareRooms", () => {
  const base = rooms({ valid: { a: [3, 3], b: [3, 3], c: [2, 3], d: [3, 3] } });

  it("passes the same numbers", () => {
    expect(compareRooms(base, base)).toEqual({ failures: [], notes: [] });
  });

  it("passes a drop of 5 points or less without a collapsed case", () => {
    // 11/12 → 10/12 is about 8 points; 40/40 → 38/40 is 5.
    const big = rooms({ valid: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`c${i}`, [2, 2]])) });
    const now = rooms({ valid: { ...big.checks.valid, c0: [1, 2], c1: [1, 2] } });
    expect(compareRooms(big, now).failures).toEqual([]);
  });

  it("fails a drop of more than 5 points", () => {
    const now = rooms({ valid: { a: [3, 3], b: [2, 3], c: [1, 3], d: [3, 3] } });
    expect(compareRooms(base, now).failures).toEqual(["valid: 75% (baseline 92%, −17 pts)"]);
  });

  it("fails a 3/3 case that falls to 1/3", () => {
    const wide = rooms({ valid: { ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`c${i}`, [3, 3]])) } });
    const now = rooms({ valid: { ...wide.checks.valid, c0: [1, 3] } });
    expect(compareRooms(wide, now).failures).toEqual(["valid c0: 1/3 (baseline 3/3)"]);
  });

  it("doesn't fail a case that was already flaky", () => {
    const now = rooms({ valid: { ...base.checks.valid, c: [0, 3] } });
    expect(compareRooms(base, now).failures).toEqual(["valid: 75% (baseline 92%, −17 pts)"]);
  });

  it("only notes a drop in a report-only check", () => {
    const b = rooms({ clean: { a: [3, 3], b: [3, 3] } });
    const now = rooms({ clean: { a: [1, 3], b: [2, 3] } });
    expect(compareRooms(b, now)).toEqual({ failures: [], notes: ["clean: 50% (baseline 100%, −50 pts)"] });
  });

  it("compares only the cases both runs have (--only)", () => {
    const now = rooms({ valid: { c: [2, 3] } });
    expect(compareRooms(base, now)).toEqual({ failures: [], notes: [] });
  });

  it("notes judge drops, model and prompt changes, but never fails on them", () => {
    const b = rooms(base.checks, { judges: { "mood-fit": { passed: 9, judged: 10 } } });
    const now = rooms(base.checks, { model: "x", promptVersion: "def5678-9999999999", judges: { "mood-fit": { passed: 5, judged: 10 } } });
    const v = compareRooms(b, now);
    expect(v.failures).toEqual([]);
    expect(v.notes).toEqual([
      "model x (baseline m)",
      "system prompt changed (def5678-9999999999, baseline abc1234-0123456789)",
      "judge mood-fit: 50% (baseline 90%)",
    ]);
  });

  it("doesn't call a new commit a prompt change", () => {
    expect(compareRooms(base, rooms(base.checks, { promptVersion: "fff0000-0123456789" })).notes).toEqual([]);
  });
});

describe("comparePlanning", () => {
  const base = planning({ low: { fails: [], flags: [] }, idk: { fails: ["Today not clear"], flags: ["date"] } });

  it("passes the same fails", () => {
    expect(comparePlanning(base, base)).toEqual({ failures: [], notes: [] });
  });

  it("fails a new kind of hard fail", () => {
    const now = planning({ low: { fails: ["AskText in tap mode"], flags: [] }, idk: { fails: ["Today not clear"], flags: [] } });
    expect(comparePlanning(base, now).failures).toEqual(["low: AskText in tap mode"]);
  });

  it("notes new flags without failing", () => {
    const now = planning({ low: { fails: [], flags: ["payoff"] }, idk: base.students.idk! });
    expect(comparePlanning(base, now)).toEqual({ failures: [], notes: ["low: new flag payoff"] });
  });
});

describe("failKind", () => {
  it.each([
    ["2 turn(s) didn't parse", "a turn didn't parse"],
    ["AskText in tap mode (turn 3)", "AskText in tap mode"],
    ["short path asked 4 questions", "short path ran long"],
    ["hit the turn limit", "too many turns"],
    ["9 turns", "too many turns"],
    ["Today has 4 Musts", "Today not clear"],
    ["a Must outside 1–15 min", "Today not clear"],
    ["no tomorrow step", "Today not clear"],
    ["error: 500 upstream", "error"],
  ])("%s → %s", (fail, kind) => expect(failKind(fail)).toBe(kind));

  it("keeps a flag's kind", () => {
    expect(flagKind("date: Bio final 2027-01-20")).toBe("date");
    expect(flagKind("payoff: pizza")).toBe("payoff");
  });
});

describe("readVerdict", () => {
  it("reads a JSON reply, fenced or not", () => {
    expect(readVerdict('```json\n{"label": "Fits", "explanation": "Rainy Tokyo at night."}\n```', MOOD_FIT)).toEqual({
      label: "fits",
      explanation: "Rainy Tokyo at night.",
    });
  });

  it("refuses a label the judge doesn't have", () => {
    expect(readVerdict('{"label": "great"}', MOOD_FIT)).toBeNull();
    expect(readVerdict("fits", MOOD_FIT)).toBeNull();
  });
});
