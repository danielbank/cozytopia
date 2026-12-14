import { describe, expect, it } from "vitest";
import { clearMyStickies, tidyBoard } from "./actions";
import { boardContext, createDelivery } from "./delivery";
import { makeVibe, parseBoard, serializeBoard } from "./model";
import { createBoardStore } from "./store";
import {
  CHECKLIST_STARTER,
  finishTimer,
  backToFocus,
  breakMinutes,
  seeTimer,
  takeBreak,
  formatClock,
  inHeadsUp,
  keepGoing,
  makeTimer,
  overMs,
  pauseTimer,
  remainingMs,
  resetTimer,
  sanitizeTimer,
  setTimerMinutes,
  startTimer,
  tableMarkdown,
  tableStickySize,
  timerPhase,
} from "./timer";

const MIN = 60_000;

describe("tableMarkdown", () => {
  it("makes a GFM table with a lettered header row", () => {
    expect(tableMarkdown(3, 2)).toBe("| A | B | C |\n| --- | --- | --- |\n|   |   |   |");
  });

  it("counts the header as one of the rows", () => {
    const lines = tableMarkdown(2, 4).split("\n");
    expect(lines).toHaveLength(5); // header, rule, 3 body rows
  });

  it("clamps to 1–6 columns and 1–8 rows", () => {
    expect(tableMarkdown(99, 99).split("\n")).toHaveLength(9);
    expect(tableMarkdown(99, 1).split("\n")[0]).toBe("| A | B | C | D | E | F |");
    expect(tableMarkdown(0, 0)).toBe("| A |\n| --- |");
  });

  it("sizes the sticky to the grid, within the sticky limits", () => {
    expect(tableStickySize(3, 3)).toEqual({ w: 232, h: 156 });
    expect(tableStickySize(6, 8).w).toBeLessThanOrEqual(480);
  });
});

describe("the checklist starter", () => {
  it("is one empty task item, caret-ready", () => {
    expect(CHECKLIST_STARTER).toBe("- [ ] ");
  });
});

describe("timer math", () => {
  const t0 = 1_000_000;

  it("starts stopped at its length", () => {
    const t = makeTimer(25);
    expect(timerPhase(t, t0)).toBe("stopped");
    expect(remainingMs(t, t0)).toBe(25 * MIN);
  });

  it("stores the end time, so a reload later still knows how much is left", () => {
    const running = startTimer(makeTimer(25), t0);
    expect(running.endsAt).toBe(t0 + 25 * MIN);
    // A real save/load trip through JSON text, as the Board stores it, not a clone.
    const saved = JSON.stringify(running);
    const reloaded = sanitizeTimer(JSON.parse(saved));
    expect(timerPhase(reloaded, t0 + 10 * MIN)).toBe("running");
    expect(remainingMs(reloaded, t0 + 10 * MIN)).toBe(15 * MIN);
  });

  it("pauses with the time left, and resumes from there", () => {
    const paused = pauseTimer(startTimer(makeTimer(25), t0), t0 + 5 * MIN);
    expect(timerPhase(paused, t0 + 60 * MIN)).toBe("paused");
    expect(remainingMs(paused, t0 + 60 * MIN)).toBe(20 * MIN); // the clock doesn't run while paused
    const resumed = startTimer(paused, t0 + 60 * MIN);
    expect(resumed.endsAt).toBe(t0 + 80 * MIN);
  });

  it("is done once the end time passes, even if nobody was watching", () => {
    const running = startTimer(makeTimer(5), t0);
    expect(timerPhase(running, t0 + 5 * MIN)).toBe("done");
    expect(timerPhase(finishTimer(running), t0)).toBe("done");
  });

  it("resets to its full length, stopped", () => {
    const t = resetTimer(finishTimer(startTimer(makeTimer(15), t0)));
    expect(timerPhase(t, t0)).toBe("stopped");
    expect(remainingMs(t, t0)).toBe(15 * MIN);
  });

  it("only changes length while stopped, within 1–180 minutes", () => {
    expect(setTimerMinutes(makeTimer(25), 26).minutes).toBe(26);
    expect(setTimerMinutes(makeTimer(1), 0).minutes).toBe(1);
    expect(setTimerMinutes(makeTimer(180), 999).minutes).toBe(180);
    const running = startTimer(makeTimer(25), t0);
    expect(setTimerMinutes(running, 5)).toBe(running);
  });

  it("formats the clock", () => {
    expect(formatClock(25 * MIN)).toBe("25:00");
    expect(formatClock(59_001)).toBe("01:00");
    expect(formatClock(65 * MIN)).toBe("1:05:00");
  });
});

describe("timer stickies on the Board", () => {
  it("are saved and loaded with their state; junk is repaired", () => {
    const board = createBoardStore([makeVibe()]);
    const r = board.getState().add({ kind: "timer", text: "Focus", timer: startTimer(makeTimer(25), 5000) });
    expect(r.ok).toBe(true);
    const loaded = parseBoard(serializeBoard(board.getState().stickies))!;
    const t = loaded.find((s) => s.kind === "timer")!;
    expect(t.text).toBe("Focus");
    expect(t.timer).toEqual({ minutes: 25, endsAt: 5000 + 25 * MIN, leftMs: null, done: false, endedAt: null });

    const junk = parseBoard(JSON.stringify({ stickies: [{ id: "t1", kind: "timer", timer: { minutes: "lots", endsAt: -4, leftMs: 1e12 } }] }))!;
    expect(junk.find((s) => s.id === "t1")?.timer).toEqual({ minutes: 25, endsAt: null, leftMs: 180 * MIN, done: false, endedAt: null });
  });

  it("older boards without timers still load", () => {
    const old = JSON.stringify({ v: 1, stickies: [{ id: "a", kind: "study", text: "hi" }] });
    expect(parseBoard(old)!.map((s) => s.kind)).toEqual(["vibe", "study"]);
  });

  it("setTimer updates a timer (and makes a temporary one permanent)", () => {
    const board = createBoardStore([makeVibe()]);
    const { id } = board.getState().add({ kind: "timer" }) as { id: string };
    board.setState((b) => ({ stickies: b.stickies.map((s) => (s.id === id ? { ...s, temporary: true } : s)) }));
    board.getState().setTimer(id, setTimerMinutes(makeTimer(), 10));
    const s = board.getState().stickies.find((x) => x.id === id)!;
    expect(s.timer?.minutes).toBe(10);
    expect(s.temporary).toBe(false);
  });

  it("are tidied and cleared like any sticky", () => {
    const board = createBoardStore([makeVibe()]);
    board.getState().add({ kind: "timer", x: 90, y: 90, rotation: 30 });
    expect(tidyBoard(board, 1440, 900)).toBe(1);
    expect(clearMyStickies(board)).toBe(1);
    expect(board.getState().stickies.map((s) => s.kind)).toEqual(["vibe"]);
  });
});

describe("Timer delivery", () => {
  const setup = () => {
    const board = createBoardStore([makeVibe()]);
    const d = createDelivery(board, () => ({ w: 1440, h: 900 }), () => []);
    return { board, d };
  };

  it("lands a stopped timer of that length, once", () => {
    const { board, d } = setup();
    d.startGeneration({ id: "g1", temporary: false });
    const id = d.deliverTimer("focus", { minutes: 25, label: "Focus block" });
    expect(d.deliverTimer("focus", { minutes: 25, label: "Focus block" })).toBeNull();
    const s = board.getState().stickies.find((x) => x.id === id)!;
    expect(s).toMatchObject({ kind: "timer", origin: "model", text: "Focus block" });
    expect(s.timer).toEqual({ minutes: 25, endsAt: null, leftMs: null, done: false, endedAt: null });
    expect(s.temporary).toBeUndefined();
  });

  it("is temporary from a recorded scene", () => {
    const { board, d } = setup();
    d.startGeneration({ id: "g2", temporary: true });
    const id = d.deliverTimer("rest", { minutes: 5 });
    expect(board.getState().stickies.find((x) => x.id === id)?.temporary).toBe(true);
  });

  it("clamps the length", () => {
    const { board, d } = setup();
    d.startGeneration({ id: "g3", temporary: false });
    const id = d.deliverTimer("t", { minutes: 999 });
    expect(board.getState().stickies.find((x) => x.id === id)?.timer?.minutes).toBe(180);
  });

  it("lands clear of a sticky that's still streaming in", () => {
    const { board, d } = setup();
    d.startGeneration({ id: "g5", temporary: false });
    const held = d.reserve("goals")!;
    const id = d.deliverTimer("timer", { minutes: 25 });
    const t = board.getState().stickies.find((x) => x.id === id)!;
    expect({ x: t.x, y: t.y }).not.toEqual({ x: held.x, y: held.y });
  });

  it("shows timers in the board summary the model sees", () => {
    const { board, d } = setup();
    d.startGeneration({ id: "g4", temporary: false });
    const id = d.deliverTimer("focus", { minutes: 25, label: "Focus block" });
    const ctx = boardContext(board.getState().stickies);
    expect(ctx).toContain(`- ${id}: 25 min, "Focus block"`);
    expect(ctx).toMatch(/never rewrite or Remove a timer unless the user explicitly asks/);
  });
});

describe("the timer's gentle ending", () => {
  const t0 = 1_000_000;

  it("gives a heads-up in the last two minutes of a running timer", () => {
    const t = startTimer(makeTimer(25), t0);
    expect(inHeadsUp(t, t0 + 22 * MIN)).toBe(false);
    expect(inHeadsUp(t, t0 + 23 * MIN)).toBe(true);
    expect(inHeadsUp(t, t0 + 24.5 * MIN)).toBe(true);
    expect(inHeadsUp(t, t0 + 25 * MIN)).toBe(false); // finished
  });

  it("gives none while paused, or on a timer too short to need one", () => {
    expect(inHeadsUp(pauseTimer(startTimer(makeTimer(25), t0), t0 + 24 * MIN), t0 + 24 * MIN)).toBe(false);
    expect(inHeadsUp(startTimer(makeTimer(4), t0), t0 + 3 * MIN)).toBe(false);
    expect(inHeadsUp(startTimer(makeTimer(5), t0), t0 + 3 * MIN)).toBe(true);
  });

  it("remembers when it ran out", () => {
    const done = finishTimer(startTimer(makeTimer(25), t0));
    expect(done.endedAt).toBe(t0 + 25 * MIN);
    expect(timerPhase(done, t0 + 30 * MIN)).toBe("done");
  });

  it("keeps going past the end, counting up from when it ran out", () => {
    const over = keepGoing(finishTimer(startTimer(makeTimer(25), t0)), t0 + 26 * MIN);
    expect(timerPhase(over, t0 + 26 * MIN)).toBe("over");
    expect(over.done).toBe(false); // the glow stops
    expect(overMs(over, t0 + 31 * MIN)).toBe(6 * MIN);
    expect(formatClock(overMs(over, t0 + 31 * MIN))).toBe("06:00");
  });

  it("counts from the click for a timer finished before the end was kept", () => {
    const old = { ...makeTimer(25), done: true };
    expect(overMs(keepGoing(old, t0), t0 + MIN)).toBe(MIN);
  });

  it("only keeps going from a finished timer", () => {
    const running = startTimer(makeTimer(25), t0);
    expect(keepGoing(running, t0)).toBe(running);
  });

  it("Done after keeping going resets it to its length, stopped", () => {
    const over = keepGoing(finishTimer(startTimer(makeTimer(15), t0)), t0 + 16 * MIN);
    const reset = resetTimer(over);
    expect(timerPhase(reset, t0 + 20 * MIN)).toBe("stopped");
    expect(remainingMs(reset, t0)).toBe(15 * MIN);
    expect(overMs(reset, t0 + 20 * MIN)).toBe(0);
  });

  it("keeps its length fixed while past the end", () => {
    const over = keepGoing(finishTimer(startTimer(makeTimer(15), t0)), t0 + 16 * MIN);
    expect(setTimerMinutes(over, 50)).toBe(over);
  });

  it("restores a stored past-the-end timer, and drops an end time on a running one", () => {
    expect(timerPhase(sanitizeTimer({ minutes: 25, endedAt: t0 }), t0 + MIN)).toBe("over");
    expect(sanitizeTimer({ minutes: 25, endsAt: t0 + MIN, endedAt: t0 }).endedAt).toBeNull();
    expect(sanitizeTimer({ minutes: 25, endedAt: "soon" }).endedAt).toBeNull();
  });
});

describe("when a timer finishes", () => {
  const t0 = 1_000_000;
  const MIN = 60_000;
  it("touching it only quiets it: the choice of what next stays", () => {
    const done = finishTimer(startTimer(makeTimer(25), t0));
    const seen = seeTimer(done);
    expect(seen.seen).toBe(true);
    expect(timerPhase(seen, t0 + 26 * MIN)).toBe("done");
    expect(seeTimer(seen)).toBe(seen);
  });

  it("a break counts down 5 minutes (10 after a long block) and remembers the focus length", () => {
    const b = takeBreak(finishTimer(startTimer(makeTimer(25), t0)), t0 + 25 * MIN);
    expect(b).toMatchObject({ minutes: 5, breakFor: 25, done: false });
    expect(timerPhase(b, t0 + 26 * MIN)).toBe("running");
    expect(breakMinutes(50)).toBe(10);
  });

  it("after the break: back to it starts the focus length again; reset puts it back, stopped", () => {
    const b = finishTimer(takeBreak(finishTimer(startTimer(makeTimer(25), t0)), t0));
    const back = backToFocus(b, t0 + 6 * MIN);
    expect(back).toMatchObject({ minutes: 25, done: false, endsAt: t0 + 6 * MIN + 25 * MIN });
    expect(back.breakFor).toBeUndefined();
    expect(resetTimer(b)).toEqual(makeTimer(25));
  });

  it("keeps the new fields only when they mean something", () => {
    expect(sanitizeTimer({ minutes: 5, done: true, seen: true, breakFor: 25 })).toMatchObject({ seen: true, breakFor: 25 });
    expect(sanitizeTimer({ minutes: 5, seen: true })).not.toHaveProperty("seen");
  });
});
