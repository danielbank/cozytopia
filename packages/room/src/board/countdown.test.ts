import { describe, expect, it } from "vitest";
import { boardContext, createDelivery } from "./delivery";
import { makeVibe, parseBoard, serializeBoard } from "./model";
import { createBoardStore } from "./store";
import {
  addDays,
  bigText,
  dateText,
  clearPast,
  cleanEvents,
  countdownSummary,
  countdownView,
  daysUntil,
  isCalendarDate,
  localDate,
  rowText,
  rowWhen,
  sanitizeCountdown,
  viewOrder,
  whenText,
} from "./countdown";

describe("countdown day math", () => {
  it("counts whole calendar days", () => {
    expect(daysUntil("2026-12-19", "2026-12-12")).toBe(7);
    expect(daysUntil("2026-12-12", "2026-12-12")).toBe(0);
    expect(daysUntil("2026-12-10", "2026-12-12")).toBe(-2);
    expect(daysUntil("2027-01-01", "2026-12-31")).toBe(1);
    expect(daysUntil("2028-03-01", "2028-02-28")).toBe(2); // leap year
  });

  it("isn't shifted by a daylight-saving change", () => {
    // US clocks spring forward on 2027-03-14 and fall back on 2026-11-01.
    expect(daysUntil("2027-03-15", "2027-03-13")).toBe(2);
    expect(daysUntil("2026-11-02", "2026-10-31")).toBe(2);
  });

  it("reads today from the device's local date, either side of midnight", () => {
    expect(localDate(new Date(2026, 11, 12, 23, 59, 59))).toBe("2026-12-12");
    expect(localDate(new Date(2026, 11, 13, 0, 0, 1))).toBe("2026-12-13");
    const before = localDate(new Date(2026, 11, 12, 23, 59));
    const after = localDate(new Date(2026, 11, 13, 0, 1));
    expect(daysUntil("2026-12-19", before) - daysUntil("2026-12-19", after)).toBe(1);
  });

  it("words the count", () => {
    expect([4, 1, 0, -1, -3].map(whenText)).toEqual(["in 4 days", "tomorrow", "today", "yesterday", "3 days ago"]);
  });

  it("accepts real calendar dates only", () => {
    expect(isCalendarDate("2026-12-19")).toBe(true);
    expect(isCalendarDate("2026-02-30")).toBe(false);
    expect(isCalendarDate("2026-12-1")).toBe(false);
    expect(isCalendarDate("+5d")).toBe(false);
    expect(isCalendarDate(20261219)).toBe(false);
  });
});

describe("countdown state", () => {
  it("cleans events: trimmed labels, at most 8, sorted, undated last", () => {
    const raw = [
      { label: "  Chem  ", date: "2026-12-23" },
      { label: "Physics final", date: "2026-12-3" }, // a half-typed date: kept, with no date
      { label: "Bio exam", date: "2026-12-19" },
      { label: "", date: "" },
      null,
      ...Array.from({ length: 10 }, (_, i) => ({ label: `x${i}`, date: `2027-01-${String(i + 10)}` })),
    ];
    const events = cleanEvents(raw);
    expect(events).toHaveLength(8);
    expect(events.slice(0, 2)).toEqual([
      { label: "Bio exam", date: "2026-12-19" },
      { label: "Chem", date: "2026-12-23" },
    ]);
    expect(events.at(-1)).toEqual({ label: "Physics final", date: "" });
  });

  it("keeps a start row's due date through a save, and drops one that isn't a real later day", () => {
    expect(cleanEvents([{ label: "Essay · due Jan 15", date: "2027-01-08", due: "2027-01-15" }])).toEqual([
      { label: "Essay · due Jan 15", date: "2027-01-08", due: "2027-01-15" },
    ]);
    expect(cleanEvents([{ label: "Essay", date: "2027-01-08", due: "soon" }])).toEqual([{ label: "Essay", date: "2027-01-08" }]);
    expect(cleanEvents([{ label: "Essay", date: "2027-01-08", due: "2027-01-08" }])).toEqual([{ label: "Essay", date: "2027-01-08" }]);
  });

  it("drops exact repeats", () => {
    const bio = { label: "Bio exam", date: "2026-12-19" };
    expect(cleanEvents([bio, { ...bio, label: "bio exam " }, bio])).toEqual([bio]);
  });

  it("sanitizes whatever storage holds", () => {
    expect(sanitizeCountdown(undefined)).toEqual({ events: [] });
    expect(sanitizeCountdown({ events: "nope" })).toEqual({ events: [] });
    expect(sanitizeCountdown({ events: [{ label: 3, date: "2026-12-19" }] })).toEqual({ events: [{ label: "", date: "2026-12-19" }] });
    expect(sanitizeCountdown({ events: [{ label: "Lab", date: 7 }] })).toEqual({ events: [{ label: "Lab", date: "" }] });
  });

  it("shows the nearest upcoming event large, the rest by date, and past ones last", () => {
    const c = {
      events: cleanEvents([
        { label: "Essay", date: "2026-12-24" },
        { label: "Quiz", date: "2026-12-10" },
        { label: "Bio", date: "2026-12-12" },
        { label: "Chem", date: "2026-12-20" },
        { label: "Lab", date: "2026-12-11" },
      ]),
    };
    const v = countdownView(c, "2026-12-12");
    expect(v.next).toMatchObject({ label: "Bio", days: 0 });
    expect(v.later.map((r) => r.label)).toEqual(["Chem", "Essay"]);
    expect(v.past.map((r) => [r.label, r.days])).toEqual([
      ["Lab", -1],
      ["Quiz", -2],
    ]);
    expect(clearPast(c, "2026-12-12").events.map((e) => e.label)).toEqual(["Bio", "Chem", "Essay"]);
  });

  it("lists events in the face's order: upcoming, no date yet, then past", () => {
    const c = {
      events: cleanEvents([
        { label: "Quiz", date: "2026-12-10" },
        { label: "Someday", date: "" },
        { label: "Chem", date: "2026-12-20" },
        { label: "Bio", date: "2026-12-12" },
      ]),
    };
    expect(countdownView(c, "2026-12-12").undated.map((r) => r.label)).toEqual(["Someday"]);
    expect(viewOrder(c, "2026-12-12").map((e) => e.label)).toEqual(["Bio", "Chem", "Someday", "Quiz"]);
    expect(clearPast(c, "2026-12-12").events.map((e) => e.label)).toEqual(["Bio", "Chem", "Someday"]);
  });

  it("a past date on a plan's Dates reads still open; on the student's own countdown it says how long ago", () => {
    expect(rowWhen({ date: "2026-12-10", days: -2 }, true)).toBe("still open");
    expect(rowWhen({ date: "2026-12-10", days: -2 }, false)).toBe("2 days ago");
    expect(rowWhen({ date: "2026-12-15", days: 3 }, true)).toBe("3 days");
    expect(rowWhen({ date: "", days: NaN }, true)).toBe("no date yet");
  });

  it("says long counts in weeks, then months", () => {
    expect([0, 1, 7, 59, 60, 247, 400].map(bigText)).toEqual([
      "Today",
      "Tomorrow",
      "7 days",
      "59 days",
      "9 weeks",
      "35 weeks",
      "13 months",
    ]);
    expect([-3, -1, 0, 1, 2, 90].map(rowText)).toEqual(["3 days ago", "yesterday", "today", "tomorrow", "2 days", "13 weeks"]);
  });

  it("reads dates the way the face shows them", () => {
    expect(dateText("2026-12-19", true)).toBe("Sat, Dec 19");
    expect(dateText("2027-01-08", false)).toBe("Jan 8");
    expect(dateText("", true)).toBe("");
  });

  it("moves a date by days across months and years", () => {
    expect(addDays("2026-12-28", 7)).toBe("2027-01-04");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("tells a screen reader the nearest event and its count", () => {
    const c = {
      events: cleanEvents([
        { label: "Lab report", date: "2026-12-12" },
        { label: "Bio", date: "2026-12-19" },
        { label: "Quiz", date: "2026-12-10" },
      ]),
    };
    expect(countdownSummary(c, "Finals", "2026-12-12")).toBe("Countdown, Finals: Lab report is today, and 2 more");
    expect(countdownSummary({ events: [{ label: "Driving test", date: "2027-01-08" }] }, "", "2026-12-12")).toBe(
      "Countdown: Driving test in 27 days",
    );
    expect(countdownSummary({ events: [] }, "", "2026-12-12")).toBe("Countdown: no dates yet");
    expect(countdownSummary({ events: [{ label: "Quiz", date: "2026-12-10" }] }, "", "2026-12-12")).toBe(
      "Countdown: nothing coming up, and 1 more",
    );
  });

  it("has nothing large when every event has passed", () => {
    const v = countdownView({ events: [{ label: "Old", date: "2026-01-01" }] }, "2026-12-12");
    expect(v.next).toBeNull();
    expect(v.past).toHaveLength(1);
  });
});

describe("Countdown delivery", () => {
  const setup = () => {
    const board = createBoardStore([makeVibe()]);
    const d = createDelivery(
      board,
      () => ({ w: 1440, h: 900 }),
      () => [],
    );
    return { board, d };
  };
  const BIO = { label: "Bio exam", date: "2026-12-19" };
  const CHEM = { label: "Chem", date: "2026-12-23" };
  const PHYS = { label: "Physics", date: "2026-12-30" };
  const find = (board: ReturnType<typeof setup>["board"], id: string | null) => board.getState().stickies.find((s) => s.id === id);

  it("lands one countdown with every event, once (a bad date becomes no date yet)", () => {
    const { board, d } = setup();
    d.startGeneration({ id: "g1", temporary: false });
    const id = d.deliverCountdown("exams", { title: "Finals", events: [CHEM, BIO, { label: "Bad", date: "Friday" }] });
    expect(d.deliverCountdown("exams", { title: "Finals", events: [CHEM, BIO, { label: "Bad", date: "Friday" }] })).toBeNull();
    expect(find(board, id)).toMatchObject({
      kind: "countdown",
      origin: "model",
      text: "Finals",
      countdown: { events: [BIO, CHEM, { label: "Bad", date: "" }] },
    });
  });

  it("waits while it has no real dates yet", () => {
    const { board, d } = setup();
    d.startGeneration({ id: "g1", temporary: false });
    expect(d.deliverCountdown("exams", { title: "Finals", events: [] })).toBeNull();
    expect(d.deliverCountdown("exams", { title: "Finals", events: [{ label: "Bio exam", date: "2026-12-1" }] })).toBeNull();
    const id = d.deliverCountdown("exams", { title: "Finals", events: [BIO] });
    expect(find(board, id)?.countdown?.events).toEqual([BIO]);
  });

  it("catches up an event that arrived a render late, in place", () => {
    const { board, d } = setup();
    d.startGeneration({ id: "g1", temporary: false });
    const id = d.deliverCountdown("exams", { title: "Finals", events: [BIO] });
    expect(d.deliverCountdown("exams", { title: "Finals", events: [BIO, CHEM] })).toBe(id);
    expect(board.getState().stickies.filter((s) => s.kind === "countdown")).toHaveLength(1);
    expect(find(board, id)?.countdown?.events).toEqual([BIO, CHEM]);
  });

  it("adds a date to the user's countdown with `replaces`, keeping its spot and title", () => {
    const { board, d } = setup();
    const r = board.getState().add({ kind: "countdown", text: "My exams", countdown: { events: [BIO, CHEM] } });
    const mine = r.ok ? r.id : "";
    const before = find(board, mine)!;
    d.startGeneration({ id: "g2", temporary: false });
    expect(d.deliverCountdown("exams", { title: "", events: [BIO, CHEM, PHYS], replaces: mine })).toBe(mine);
    const after = find(board, mine)!;
    expect(after.countdown?.events).toEqual([BIO, CHEM, PHYS]);
    expect(after.text).toBe("My exams");
    expect({ x: after.x, y: after.y }).toEqual({ x: before.x, y: before.y });
    expect(board.getState().stickies.filter((s) => s.kind === "countdown")).toHaveLength(1);
  });

  it("is in the board summary with today's date, its id and events", () => {
    const { board, d } = setup();
    d.startGeneration({ id: "g1", temporary: false });
    const id = d.deliverCountdown("exams", { title: "Finals", events: [BIO, CHEM] });
    const ctx = boardContext(board.getState().stickies, "2026-12-12");
    expect(ctx).toContain("Today is 2026-12-12");
    expect(ctx).toContain(`- ${id}: "Finals": "Bio exam" 2026-12-19, "Chem" 2026-12-23`);
    expect(ctx).toMatch(/Never Remove a countdown unless the user explicitly asks/);
  });

  it("survives being saved and read back", () => {
    const { board, d } = setup();
    d.startGeneration({ id: "g1", temporary: false });
    const id = d.deliverCountdown("exams", { title: "Finals", events: [BIO, CHEM] });
    const back = parseBoard(serializeBoard(board.getState().stickies))!.find((s) => s.id === id);
    expect(back).toMatchObject({ kind: "countdown", text: "Finals", countdown: { events: [BIO, CHEM] } });
  });
});
