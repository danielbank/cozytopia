import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { landSystem } from "../planning/land";
import { MAX_STICKIES, makeSticky, makeVibe, type BoardSticky } from "./model";
import { createBoardStore } from "./store";
import { bringBack, parsePutAway, putAwayStore, serializePutAway } from "./putAway";

const sample = () => makeSticky({ id: "orange", origin: "model", text: "## Orange math 🍊\n- 6 trees × 8 oranges = **48**" });
const mine = () => makeSticky({ id: "mine", text: "bio essay due fri" });

beforeEach(() => {
  putAwayStore.setState({ notes: [] });
  // landSystem reads the viewport and listens for the first touch.
  vi.stubGlobal("window", { innerWidth: 1600, innerHeight: 1000, addEventListener: () => {}, removeEventListener: () => {} });
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("landing a System", () => {
  it("puts notes away instead of losing them, the student's own included, and says so", () => {
    const board = createBoardStore([makeVibe(), sample(), mine()]);
    landSystem([], board);
    vi.runAllTimers();
    expect(board.getState().stickies.map((s) => s.id)).toEqual(["vibe"]);
    expect(
      putAwayStore
        .getState()
        .notes.map((s) => s.id)
        .sort(),
    ).toEqual(["mine", "orange"]);
    expect(board.getState().notice?.msg).toBe("Your plan is up. 2 notes are put away: bring them back from Once a week.");
  });

  it("Undo puts the whole Board back and takes the notes out of the put-away pile", () => {
    const board = createBoardStore([makeVibe(), sample(), mine()]);
    landSystem([], board);
    vi.runAllTimers();
    board.getState().notice!.undo!();
    expect(board.getState().stickies.map((s) => s.id)).toEqual(["vibe", "orange", "mine"]);
    expect(putAwayStore.getState().notes).toEqual([]);
  });

  it("keeps the old message when nothing is put away (a note of only to-dos folds into the plan)", () => {
    const board = createBoardStore([makeVibe(), makeSticky({ id: "todos", text: "- [ ] bio essay due fri" })]);
    landSystem([], board);
    vi.runAllTimers();
    expect(board.getState().notice?.msg).toBe("Your plan is up. Your old stickies are folded into it, and kept in Deleted.");
  });
});

describe("bringBack", () => {
  it("puts every note back on the wall, in a free spot, and empties the pile", () => {
    const board = createBoardStore([makeVibe()]);
    putAwayStore.setState({ notes: [sample()] });
    expect(bringBack(board, { w: 1600, h: 1000 })).toBe(1);
    const back = board.getState().stickies.find((s) => s.id === "orange")!;
    expect(back.text).toContain("Orange math");
    expect(back.temporary).toBeFalsy();
    expect(putAwayStore.getState().notes).toEqual([]);
  });

  it("stops at a full Board and keeps the rest put away", () => {
    const full: BoardSticky[] = [makeVibe(), ...Array.from({ length: MAX_STICKIES - 2 }, (_, i) => makeSticky({ id: `s${i}` }))];
    const board = createBoardStore(full);
    putAwayStore.setState({
      notes: [makeSticky({ id: "a", origin: "model", text: "a" }), makeSticky({ id: "b", origin: "model", text: "b" })],
    });
    expect(bringBack(board, { w: 1600, h: 1000 })).toBe(1);
    expect(board.getState().stickies).toHaveLength(MAX_STICKIES);
    expect(putAwayStore.getState().notes.map((s) => s.id)).toEqual(["b"]);
  });
});

describe("the stored pile", () => {
  it("round-trips, and drops anything that isn't a usable sticky", () => {
    expect(parsePutAway(serializePutAway([sample()]))?.map((s) => s.id)).toEqual(["orange"]);
    expect(parsePutAway('{"notes":[{"nope":1}, 4]}')).toEqual([]);
    expect(parsePutAway("not json")).toBeNull();
  });
});
