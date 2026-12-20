import { describe, expect, it } from "vitest";
import { makeSticky, makeVibe } from "../board/model";
import { putAwayOf } from "./putAway";
import { makeCountdown } from "../board/countdown";
import { planningPrompt } from "./prompt";
import {
  boardDeadlines,
  missedDeadlines,
  parseWhen,
  unsureDeadlines,
  withBoardDates,
  answer,
  answerText,
  boardForPlanning,
  messagesFor,
  modeFor,
  overLimit,
  pathAfter,
  scoreLevel,
  shouldBuild,
  startSession,
  trimmedToday,
  TURN_LIMIT,
  type SessionState,
} from "./session";
import { buildSystem, CAPS, deadlineEvents, doDateFor, isNow, placeInZones, WHY, type Planned } from "./system";
import { breakdownOf, overlayPlan, readTurn, todayOf, type Part } from "./turn";

const TODAY = "2026-12-12"; // a Saturday

const CHECK = `root = Turn(next, plan)
next = CheckToday()
plan = System([today, maths, history, hs, dump, reset])
today = Today([m1, m2], [t1], "Only the first Must", "", "Find 3 sources")
m1 = Step("Open the maths sheet and do question 1", 10)
m2 = Step("Do questions 2 to 5", 40)
t1 = Step("Put the history notes in one folder", 5)
maths = Deadline("Maths sheet", "2026-12-15")
history = Deadline("History project", "2027-01-15", "2027-01-04")
hs = Breakdown("History project", [h1, h2, h3, h4])
h1 = Step("When I get home Monday, I open the doc and write the title", 5)
h2 = Step("Find 3 sources", 15)
h3 = Step("Write one paragraph per source", 20)
h4 = Step("Read it out loud once", 10)
dump = Capture(["football: anything to bring?"])
reset = WeeklyReset()`;

describe("reading a turn", () => {
  it("never blinks out mid-stream: the question and the plan only grow as each line starts", () => {
    const T = `root = Turn(next, plan)
next = CheckSteps("Final project")
plan = System([today, proj, hw, steps, dump])
today = Today([m1], [], "Only the first Must", "", "")
m1 = Step("Open the project folder", 2)
proj = Deadline("Final project", "2027-01-30", "2027-01-20")
hw = Deadline("Writing homework", "")
steps = Breakdown("Final project", [s1])
s1 = Step("Write the intro", 20)
dump = Capture([])`;
    let had = { next: false, parts: 0 };
    for (let i = 1; i <= T.length; i++) {
      const r = readTurn(T.slice(0, i), true);
      if (had.next) expect(r.next, T.slice(0, i)).not.toBeNull();
      expect(r.plan.length, T.slice(0, i)).toBeGreaterThanOrEqual(had.parts);
      had = { next: had.next || !!r.next, parts: r.plan.length };
    }
    expect(had).toEqual({ next: true, parts: 5 });
  });

  it("keeps the last plan's parts on the wall until the new plan's version of each arrives", () => {
    const last: Part[] = [
      { kind: "deadline", label: "Final project", due: "2027-01-30", doDate: "" },
      { kind: "deadline", label: "Writing homework", due: "", doDate: "" },
      { kind: "capture", items: [] },
    ];
    const streamed: Part[] = [{ kind: "deadline", label: "final project", due: "2027-01-29", doDate: "2027-01-20" }, { kind: "reset" }];
    expect(overlayPlan(last, streamed)).toEqual([streamed[0], last[1], last[2], streamed[1]]);
    expect(overlayPlan([], streamed)).toEqual(streamed);
  });

  it("reads the question and every part of the plan", () => {
    const t = readTurn(CHECK);
    expect(t.problems).toEqual([]);
    expect(t.next).toEqual({ kind: "check-today" });
    expect(t.plan.map((p) => p.kind)).toEqual(["today", "deadline", "deadline", "breakdown", "capture", "reset"]);
    expect(todayOf(t.plan)?.must[1]).toEqual({ label: "Do questions 2 to 5", minutes: 40 });
    expect(breakdownOf(t.plan, "history project")?.steps).toHaveLength(4);
  });

  it("shows the question before the plan has finished streaming", () => {
    const partial = CHECK.split("\n").slice(0, 4).join("\n");
    const t = readTurn(partial, true);
    expect(t.next).toEqual({ kind: "check-today" });
    expect(t.problems).toEqual([]);
  });

  it("reads an Ask and drops a fence", () => {
    const t = readTurn(
      '```\nroot = Turn(q)\nq = Ask("What\'s due?", ["a test", "homework", "a project", "nothing big", "extra"], true)\n```',
    );
    expect(t.next).toEqual({
      kind: "ask",
      question: "What's due?",
      chips: ["a test", "homework", "a project", "nothing big"],
      multi: true,
    });
    expect(t.plan).toEqual([]);
  });

  it("wraps a root that skipped the Turn, keeping the plan", () => {
    const t = readTurn('root = Done()\nplan = System([dump])\ndump = Capture(["a", "b"])');
    expect(t.problems).toEqual([]);
    expect(t.next).toEqual({ kind: "done" });
    expect(t.plan).toEqual([{ kind: "capture", items: ["a", "b"] }]);
    expect(readTurn('root = System([dump])\ndump = Capture(["a"])').plan).toHaveLength(1);
  });

  it("drops a sentence of prose written before the program", () => {
    const t = readTurn(
      `Homework is due this week, so I'll keep that as a Deadline with no date yet. Next, the short path asks about the semester.\n\nroot = Turn(q)\nq = Ask("Anything big before the semester ends?", ["a project", "nothing big"])`,
    );
    expect(t.problems).toEqual([]);
    expect(t.next).toMatchObject({ kind: "ask", question: "Anything big before the semester ends?" });
  });

  it("keeps statements written before the root", () => {
    const t = readTurn(
      'next = Ask("What\'s due?", ["a test", "nothing big"])\nplan = System([dump])\ndump = Capture([])\nroot = Turn(next, plan)',
    );
    expect(t.problems).toEqual([]);
    expect(t.next).toMatchObject({ kind: "ask" });
  });

  it("flags a turn with no question", () => {
    expect(readTurn("hello there").problems.length).toBeGreaterThan(0);
    expect(readTurn("root = Turn(null, plan)\nplan = System([])").problems).toContain("no next");
  });

  it("the prompt describes every component", () => {
    const p = planningPrompt();
    for (const name of [
      "Turn(",
      "Ask(",
      "AskText(",
      "CheckToday(",
      "CheckSteps(",
      "Done(",
      "Today(",
      "Deadline(",
      "Breakdown(",
      "FocusBlock(",
      "Routine(",
      "Reference(",
      "Capture(",
      "WeeklyReset(",
    ])
      expect(p).toContain(name);
  });
});

describe("the session's rules", () => {
  it("scores the level from the three rows, rounding down", () => {
    expect(scoreLevel(["yes", "yes", "yes"])).toBe("Owned");
    expect(scoreLevel(["yes", "yes", "sort of"])).toBe("Owned");
    expect(scoreLevel(["yes", "sort of", "sort of"])).toBe("Shared");
    expect(scoreLevel(["yes", "skip", "sort of"])).toBe("Shared");
    expect(scoreLevel(["sort of", "sort of", "not really"])).toBe("Carried");
    expect(scoreLevel([])).toBe("Carried");
  });

  it("types only at Owned on a normal day", () => {
    expect(modeFor("Owned", "good")).toBe("typed");
    expect(modeFor("Owned", "low")).toBe("tap");
    expect(modeFor("Shared", "good")).toBe("tap");
  });

  it("a low day takes the short path; two skips in a row switch to it", () => {
    expect(startSession("low", ["yes", "yes", "yes"]).path).toBe("short");
    let s = startSession("OK", ["yes", "sort of", "not really"]);
    expect(s.path).toBe("full");
    s = answer(s, "t1", { kind: "skip" });
    expect(s.path).toBe("full");
    s = answer(s, "t2", { kind: "idk" });
    expect(s.path).toBe("short");
    expect(s.exchanges[1]!.notes?.[0]).toMatch(/short path/);
    expect(pathAfter(s)).toBe("short");
  });

  it("builds at the turn limit, or when a third Today check comes", () => {
    let s: SessionState = startSession("good", ["yes", "yes", "yes"]);
    expect(s.mode).toBe("typed");
    for (let i = 0; i < TURN_LIMIT.typed - 1; i++)
      s = answer(s, 'root = Turn(q)\nq = Ask("x", ["a", "b"])', { kind: "chips", picked: ["a"] });
    expect(s.exchanges.at(-1)!.notes).toContain("This is the last turn: write Done() with your best full plan.");
    expect(overLimit(s)).toBe(false);
    s = answer(s, 'root = Turn(q)\nq = Ask("x", ["a", "b"])', { kind: "chips", picked: ["a"] });
    expect(shouldBuild(s, { kind: "ask", question: "y", chips: [], multi: false })).toBe(true);

    let c = startSession("OK", []);
    c = answer(c, CHECK, { kind: "check", choice: "too much" });
    expect(shouldBuild(c, { kind: "check-today" })).toBe(false);
    c = answer(c, CHECK, { kind: "check", choice: "steps too big" });
    expect(shouldBuild(c, { kind: "check-today" })).toBe(true);
    expect(trimmedToday(c)).toBe(true);
  });

  it("picks typed examples once per session, three different ones per question, and keeps them every turn", () => {
    const s = startSession("good", ["yes", "yes", "yes"]);
    expect(new Set(s.examples!.soon).size).toBe(3);
    expect(new Set(s.examples!.big).size).toBe(3);
    const ctx = { today: TODAY, timeZone: "America/Phoenix", board: "The student's board is empty." };
    const first = messagesFor(s, ctx)[0]!.content;
    expect(first).toContain(`Typed examples: due soon ${JSON.stringify(s.examples!.soon)}`);
    expect(messagesFor(answer(s, "t1", { kind: "skip" }), ctx)[0]!.content).toBe(first);
    // A session saved before examples existed still opens, without the line.
    const old: SessionState = { ...s, examples: undefined };
    expect(messagesFor(old, ctx)[0]!.content).not.toContain("Typed examples");
    // Different sessions see different subjects.
    const seen = new Set(Array.from({ length: 20 }, () => startSession("good", ["yes", "yes", "yes"]).examples!.soon).flat());
    expect(seen.size).toBeGreaterThan(6);
  });

  it("tells the model the whole conversation, answers in plain words", () => {
    let s = startSession("low", ["sort of", "not really", "yes"]);
    s = answer(s, "```\nroot = Turn(q)\n```", { kind: "chips", picked: ["a test"], typed: "maths sheet Tue" });
    const m = messagesFor(s, { today: TODAY, timeZone: "America/Phoenix", board: "The student's board is empty." });
    expect(m.map((x) => x.role)).toEqual(["user", "assistant", "user"]);
    expect(m[0]!.content).toContain("Today is 2026-12-12 (Saturday)");
    expect(m[0]!.content).toContain("Level: Shared. Mode: tap. Path: short.");
    expect(m[0]!.content).toContain("at most 15 minutes");
    expect(m[1]!.content).toBe("root = Turn(q)");
    expect(m[2]!.content).toBe('Picked: a test. Typed: "maths sheet Tue"');
    expect(answerText({ kind: "check", choice: "too much" })).toMatch(/Drop If-there's-time/);
  });

  it("knows which deadline dates the student never gave", () => {
    let s = startSession("OK", []);
    s = answer(s, "t", { kind: "text", text: "maths sheet due tuesday, a history project" });
    const plan: Part[] = [
      { kind: "deadline", label: "Maths sheet", due: "2026-12-15", doDate: "" },
      { kind: "deadline", label: "History project", due: "2027-01-20", doDate: "" },
      { kind: "deadline", label: "Bio final", due: "2027-01-20", doDate: "" },
    ];
    const old = [makeSticky({ kind: "countdown", countdown: makeCountdown([{ label: "Finals", date: "2027-01-20" }]) })];
    expect([...unsureDeadlines(plan, s, [])]).toEqual(["history project", "bio final"]);
    expect([...unsureDeadlines(plan, s, old)]).toEqual([]);
    const named = [
      makeSticky({ kind: "countdown", countdown: makeCountdown([{ label: "Start Bio final (due Jan 20)", date: "2027-01-18" }]) }),
    ];
    expect([...unsureDeadlines(plan, s, named)]).toEqual(["history project"]);
  });

  it('a date said for one thing doesn\'t date the next one named after "and"', () => {
    let s = startSession("OK", []);
    s = answer(s, "t", { kind: "text", text: "maths sheet on tuesday and a bio quiz" });
    const plan: Part[] = [
      { kind: "deadline", label: "Maths sheet", due: "2026-12-15", doDate: "" },
      { kind: "deadline", label: "Bio quiz", due: "2026-12-15", doDate: "" },
    ];
    expect([...unsureDeadlines(plan, s, [], TODAY)]).toEqual(["bio quiz"]);
  });

  it("an old Board date the model moved is a guess; one it kept (or named in a start label) isn't", () => {
    const old = [
      makeSticky({
        kind: "countdown",
        countdown: makeCountdown([
          { label: "Party", date: "2027-01-02" },
          { label: "Start Bio final (due Jan 20)", date: "2027-01-18" },
        ]),
      }),
    ];
    const plan: Part[] = [
      { kind: "deadline", label: "Party", due: "2026-12-26", doDate: "" },
      { kind: "deadline", label: "Bio final", due: "2027-01-20", doDate: "" },
    ];
    expect([...unsureDeadlines(plan, startSession("OK", []), old, TODAY)]).toEqual(["party"]);
    expect([...unsureDeadlines([{ ...plan[0]!, due: "2027-01-02" } as Part], startSession("OK", []), old, TODAY)]).toEqual([]);
  });

  it("re-planning the same wall keeps every due date, however the model misreads it", () => {
    // A first plan at Carried: History project's Dates row is its start day, due in the label.
    const first: Part[] = [
      { kind: "deadline", label: "History project", due: "2027-01-15", doDate: "2027-01-08" },
      { kind: "deadline", label: "Party", due: "2027-01-02", doDate: "" },
    ];
    const wall = buildSystem({ plan: first, level: "Carried", today: TODAY, lowDay: false }).map((p) => p.sticky);
    const events = () => wall.find((x) => x.kind === "countdown")!.countdown!.events;
    // The model is told both dates...
    expect(boardForPlanning(wall)).toContain("History project: start 2027-01-08, due 2027-01-15");
    // ...but say it still takes the start day as due, and moves the party.
    const misread: Part[] = [
      { kind: "deadline", label: "History project", due: "2027-01-08", doDate: "" },
      { kind: "deadline", label: "Party", due: "2026-12-26", doDate: "" },
    ];
    const kept = withBoardDates(misread, wall, TODAY);
    expect(kept.map((p) => (p.kind === "deadline" ? p.due : ""))).toEqual(["2027-01-15", "2027-01-02"]);
    expect([...unsureDeadlines(kept, startSession("OK", []), wall, TODAY)]).toEqual([]);
    const again = buildSystem({ plan: kept, level: "Carried", today: TODAY, lowDay: false, old: wall });
    expect(again.find((p) => p.sticky.kind === "countdown")!.sticky.countdown!.events).toEqual(events());
  });

  it("a due date in an old row's label still counts on a board saved before rows stored it", () => {
    const old = [
      makeSticky({ kind: "countdown", countdown: makeCountdown([{ label: "History project · due Jan 15", date: "2027-01-08" }]) }),
    ];
    const misread: Part[] = [{ kind: "deadline", label: "History project", due: "2027-01-08", doDate: "" }];
    expect(withBoardDates(misread, old, TODAY)).toMatchObject([{ due: "2027-01-15" }]);
  });

  it("a date on last plan's Today (this week) carries into the next plan", () => {
    const old = buildSystem({
      plan: [{ kind: "deadline", label: "Bio quiz", due: "2026-12-15", doDate: "" }],
      level: "Owned",
      today: TODAY,
      lowDay: false,
    }).map((p) => p.sticky);
    expect(boardForPlanning(old)).toContain("Bio quiz 2026-12-15");
    expect(boardDeadlines([], old, TODAY)).toEqual([{ kind: "deadline", label: "Bio quiz", due: "2026-12-15", doDate: "" }]);
    // Named again by the model: not added twice; gone by: not added at all.
    expect(boardDeadlines([{ kind: "deadline", label: "Bio quiz", due: "2026-12-15", doDate: "" }], old, TODAY)).toEqual([]);
    expect(boardDeadlines([], old, "2026-12-20")).toEqual([]);
  });

  it("counts a date tapped in answer to a question that names the thing", () => {
    let s = startSession("OK", []);
    s = answer(s, 'root = Turn(q)\nq = Ask("When is the test?", ["this week", "next week", "after the break"])', {
      kind: "chips",
      picked: ["next week"],
    });
    const plan: Part[] = [{ kind: "deadline", label: "Test", due: "2026-12-19", doDate: "" }];
    expect([...unsureDeadlines(plan, s, [], TODAY)]).toEqual([]);
  });

  it("reads the dates students write", () => {
    expect(parseWhen("bio worksheet friday", TODAY)).toBe("2026-12-18");
    expect(parseWhen("quiz on sat", TODAY)).toBe("2026-12-19");
    expect(parseWhen("tomorrow", TODAY)).toBe("2026-12-13");
    expect(parseWhen("essay jan 15", TODAY)).toBe("2027-01-15");
    expect(parseWhen("15th of march", TODAY)).toBe("2027-03-15");
    expect(parseWhen("concert dec 1", TODAY)).toBe("2027-12-01");
    expect(parseWhen("some project", TODAY)).toBeNull();
    expect(parseWhen("next week", TODAY)).toBe("2026-12-19");
    expect(parseWhen("in 2 weeks", TODAY)).toBe("2026-12-26");
    expect(parseWhen("this weekend", TODAY)).toBe("2026-12-19");
    expect(parseWhen("next friday", TODAY)).toBe("2026-12-18");
    expect(parseWhen("feb 30", TODAY)).toBeNull();
  });

  it("keeps a date the student gave when the model dropped it", () => {
    let s = startSession("OK", []);
    s = answer(s, "t", { kind: "text", text: "bio worksheet friday, maths sheet due tuesday, something soon" });
    const plan: Part[] = [{ kind: "deadline", label: "Maths sheet", due: "2026-12-15", doDate: "" }];
    expect(missedDeadlines(plan, s, TODAY)).toEqual([{ kind: "deadline", label: "Bio worksheet", due: "2026-12-18", doDate: "" }]);
  });

  it("shows the model what's open on the old board", () => {
    const text = boardForPlanning([
      makeSticky({ text: "## Tonight\n- [x] Read\n- [ ] Bio worksheet" }),
      makeSticky({ kind: "countdown", text: "Finals", countdown: makeCountdown([{ label: "Bio exam", date: "2026-12-19" }]) }),
    ]);
    expect(text).toContain("Bio worksheet");
    expect(text).not.toContain("Read");
    expect(text).toContain("Bio exam 2026-12-19");
    expect(boardForPlanning([])).toBe("The student's board is empty.");
  });

  it("folds in the student's own notes whole, but only the open to-dos of a note the model wrote", () => {
    const text = boardForPlanning([
      makeSticky({ text: "bio essay due fri" }),
      makeSticky({ origin: "model", text: "## Orange math 🍊\n- 6 trees × 8 oranges = **48**" }),
      makeSticky({ origin: "model", text: "## Bio\nCells are small.\n- [ ] Label the cell diagram\n- [x] Read ch. 2" }),
      makeSticky({ origin: "model", text: "## Words\n| es | en |\n|---|---|\n| sol | sun |", plan: { part: "reference" } }),
    ]);
    expect(text).toContain("bio essay due fri");
    expect(text).not.toContain("Orange math");
    expect(text).toContain("Label the cell diagram");
    expect(text).not.toContain("Cells are small");
    expect(text).not.toContain("Read ch. 2");
    // A System the student built is theirs, model-written or not.
    expect(text).toContain("sol | sun");
  });
});

describe("putAwayOf", () => {
  it("puts away the model's notes and the student's own with more than to-dos; folds in to-do-only notes; leaves a System's and a scene's untouched samples", () => {
    const sample = makeSticky({ origin: "model", text: "## Orange math\n- 6 × 8 = 48" });
    const asked = makeSticky({ origin: "model", text: "## Bio\n- [ ] Label the diagram" });
    const mine = makeSticky({ origin: "user", text: "my own note" });
    const mineDone = makeSticky({ origin: "user", text: "- [x] posted the form\n- [ ] email Sam" });
    const old = [
      makeVibe(),
      sample,
      asked,
      mine,
      mineDone,
      makeSticky({ origin: "user", text: "- [ ] test it\n" }),
      makeSticky({ origin: "model", text: "## Today\n- [ ] x", plan: { part: "today" } }),
      makeSticky({ origin: "model", text: "## Hawaiian words", temporary: true }),
      makeSticky({ origin: "model", text: "   " }),
    ];
    expect(putAwayOf(old).map((s) => s.id)).toEqual([sample.id, asked.id, mine.id, mineDone.id]);
  });
});

const plan = (): Part[] => readTurn(CHECK).plan;
const texts = (ps: Planned[]) => ps.map((p) => p.sticky.text);
const part = (ps: Planned[], k: string) => ps.find((p) => p.sticky.plan?.part === k)!;

describe("building the System", () => {
  it("dates: Now is this week; a do-date is 2+ days before due, never past", () => {
    expect(isNow("2026-12-15", TODAY)).toBe(true);
    expect(isNow("2026-12-19", TODAY)).toBe(false);
    expect(doDateFor("2027-01-15", "2027-01-04", TODAY)).toBe("2027-01-04");
    expect(doDateFor("2027-01-15", "2027-01-14", TODAY)).toBe("2027-01-08");
    expect(doDateFor("2026-12-20", "", TODAY)).toBe("2026-12-18");
    expect(doDateFor("2026-12-13", "", TODAY)).toBe(TODAY);
  });

  it("a Deadline's events follow the level", () => {
    expect(deadlineEvents("Essay", "2027-01-15", "2027-01-04", "Carried", TODAY)).toEqual([
      { label: "Essay · due Jan 15", date: "2027-01-04", due: "2027-01-15" },
    ]);
    expect(deadlineEvents("Essay", "2027-01-15", "2027-01-04", "Shared", TODAY)).toEqual([
      { label: "Start Essay", date: "2027-01-04", due: "2027-01-15" },
      { label: "Essay due", date: "2027-01-15" },
    ]);
    expect(deadlineEvents("Essay", "2027-01-15", "2027-01-04", "Owned", TODAY)).toEqual([{ label: "Essay", date: "2027-01-15" }]);
  });

  it("an event with no work in it (a party, a trip) is just its day, at any level", () => {
    for (const level of ["Carried", "Shared"] as const) {
      expect(deadlineEvents("Party", "2027-01-02", "2026-12-26", level, TODAY)).toEqual([{ label: "Party", date: "2027-01-02" }]);
      expect(deadlineEvents("Ski trip with Dad", "2027-02-10", "", level, TODAY)).toEqual([
        { label: "Ski trip with Dad", date: "2027-02-10" },
      ]);
    }
    // Work is still started early.
    expect(deadlineEvents("Trip report", "2027-02-10", "", "Carried", TODAY)[0]!.label).toBe("Trip report · due Feb 10");
  });

  it("Today: Musts capped, steps capped to the level, this week's dated lines, tomorrow kept aside", () => {
    const ps = buildSystem({ plan: plan(), level: "Carried", today: TODAY, lowDay: false });
    const today = part(ps, "today");
    expect(today.zone).toBe("doing");
    expect(today.sticky.text).toContain("- [ ] Do questions 2 to 5 · 15 min");
    expect(today.sticky.text).toContain("*If there's time*");
    expect(today.sticky.text).toContain("- Tue, Dec 15 · Maths sheet");
    expect(today.sticky.plan).toMatchObject({
      part: "today",
      lowDay: "Only the first must-do",
      tomorrow: "Find 3 sources",
      why: WHY.today.Carried,
    });
    // The Now deadline is on Today, not the Countdown.
    const cd = part(ps, "deadline");
    expect(cd.sticky.kind).toBe("countdown");
    expect(cd.sticky.countdown?.events).toEqual([{ label: "History project · due Jan 15", date: "2027-01-04", due: "2027-01-15" }]);
  });

  it("too much: If-there's-time goes and Musts stop at 2", () => {
    const p = plan();
    const t = p.find((x) => x.kind === "today") as Extract<Part, { kind: "today" }>;
    t.must.push({ label: "Read chapter 3", minutes: 10 });
    const ps = buildSystem({ plan: p, level: "Owned", today: TODAY, lowDay: false, trimToday: true });
    const text = part(ps, "today").sticky.text;
    expect(text).not.toContain("If there's time");
    expect(text).not.toContain("Read chapter 3");
    expect(part(ps, "capture").sticky.text).toContain("Read chapter 3");
  });

  it("Breakdowns: every step written when Carried; the first two and blanks otherwise", () => {
    const carried = part(buildSystem({ plan: plan(), level: "Carried", today: TODAY, lowDay: false }), "breakdown").sticky.text;
    expect(carried.split("\n").filter((l) => l.startsWith("- [ ]"))).toHaveLength(4);
    const shared = part(buildSystem({ plan: plan(), level: "Shared", today: TODAY, lowDay: false }), "breakdown").sticky.text;
    expect(shared).toContain("When I get home Monday");
    expect(shared).not.toContain("Write one paragraph");
    expect(shared.match(/- \[ \] …/g)).toHaveLength(2);
  });

  it("always a Brain dump and a Reset; never more than 8 stickies; overflow to the Brain dump", () => {
    const many: Part[] = [
      ...plan(),
      ...["A", "B", "C", "D"].map((n): Part => ({ kind: "breakdown", project: `Project ${n}`, steps: [{ label: "Open it", minutes: 5 }] })),
      { kind: "focus", task: "Maths sheet", next: "A 5 minute break", lowDay: "" },
      { kind: "routine", name: "After school", steps: ["Snack", "Bag on the hook", "Open Today"], lowDay: "Just open Today" },
      { kind: "reference", title: "Classes", rows: [{ label: "Maths", value: "Room 12" }] },
    ];
    const ps = buildSystem({ plan: many, level: "Shared", today: TODAY, lowDay: false });
    expect(ps.length).toBeLessThanOrEqual(CAPS.stickies);
    expect(ps.filter((p) => p.sticky.plan?.part === "capture")).toHaveLength(1);
    expect(ps.filter((p) => p.sticky.plan?.part === "reset")).toHaveLength(1);
    // Timer and note come together.
    expect(ps.some((p) => p.sticky.kind === "timer")).toBe(ps.some((p) => p.sticky.plan?.part === "focus-note"));
    const dump = part(ps, "capture").sticky.text;
    expect(dump).toContain("football: anything to bring?");
    expect(dump).toMatch(/Project [A-D]/);
  });

  it("merges every Capture the model wrote", () => {
    const p: Part[] = [
      { kind: "capture", items: ["sports"] },
      { kind: "capture", items: ["club", "sports"] },
    ];
    expect(part(buildSystem({ plan: p, level: "Owned", today: TODAY, lowDay: false }), "capture").sticky.text).toBe(
      "## Loose ends\n- [ ] sports\n- [ ] club",
    );
  });

  it("a due thing without a date lives only on Dates, not in the Brain dump too", () => {
    const p: Part[] = [
      { kind: "deadline", label: "Maths sheet", due: "", doDate: "" },
      { kind: "deadline", label: "The history projects", due: "2027-01-15", doDate: "" },
      { kind: "capture", items: ["maths sheet.", "my History Project", "Maths worksheet", "football: anything to bring?"] },
    ];
    const ps = buildSystem({ plan: p, level: "Owned", today: TODAY, lowDay: false });
    expect(part(ps, "deadline").sticky.countdown?.events.map((e) => e.label)).toEqual(["The history projects", "Maths sheet"]);
    expect(part(ps, "capture").sticky.text).toBe("## Loose ends\n- [ ] Maths worksheet\n- [ ] football: anything to bring?");
  });

  it("a Must the model dropped from Today lands in the Brain dump, as written", () => {
    const step = (label: string, minutes = 10) => ({ label, minutes });
    const today = (must: string[], ifTime: string[] = []) => ({
      kind: "today" as const,
      must: must.map((m) => step(m)),
      ifTime: ifTime.map((m) => step(m)),
      lowDay: "",
      payoff: "",
      tomorrow: "",
    });
    const before: Part[] = [
      today(["Open the maths sheet and do question 1", "Open the email draft to Ms Park", "Do questions 2 to 5"], ["Tidy the desk"]),
    ];
    // "too much": one Must left; question 2 to 5 was split into smaller steps elsewhere, the desk moved to Capture.
    const after: Part[] = [
      today(["Open the maths sheet and do question 1"]),
      { kind: "breakdown", project: "Maths", steps: [step("Do questions 2 and 3"), step("Do questions 4 and 5")] },
      { kind: "capture", items: ["tidy the desk"] },
    ];
    const dump = part(buildSystem({ plan: after, earlier: [before], level: "Owned", today: TODAY, lowDay: false }), "capture").sticky.text;
    expect(dump).toBe("## Loose ends\n- [ ] tidy the desk\n- [ ] Open the email draft to Ms Park");
  });

  it("an open item from the old board that isn't in the plan lands in the Brain dump", () => {
    const old = [
      makeSticky({ text: "## Tonight\n- [x] Read ch. 2\n- [ ] Bio worksheet p. 14\n- [ ] Email Ms Park about the field trip form" }),
      makeSticky({ text: "## Weekly reset\n- [ ] Pick next week's 1–3 Musts", plan: { part: "reset" } }),
    ];
    const p: Part[] = [
      {
        kind: "today",
        must: [{ label: "Open the bio worksheet to p. 14", minutes: 10 }],
        ifTime: [],
        lowDay: "",
        payoff: "",
        tomorrow: "",
      },
    ];
    const dump = part(buildSystem({ plan: p, level: "Owned", today: TODAY, lowDay: false, old }), "capture").sticky.text;
    expect(dump).toBe("## Loose ends\n- [ ] Email Ms Park about the field trip form");
  });

  it("an old item whose words are only scattered across the plan still lands; a Routine's steps stay put; a Breakdown step keeps its project", () => {
    const old = [
      makeSticky({ text: "- [ ] Email Ms Park" }),
      makeSticky({ text: "## Morning\n- [ ] Phone in the drawer", plan: { part: "routine" } }),
      makeSticky({ text: "## History project\n- [ ] Write the title", plan: { part: "breakdown" } }),
    ];
    const p: Part[] = [
      { kind: "today", must: [{ label: "Write the email to Mum", minutes: 10 }], ifTime: [], lowDay: "", payoff: "", tomorrow: "" },
      { kind: "capture", items: ["Ask Ms Park about the trip"] },
    ];
    const dump = part(buildSystem({ plan: p, level: "Owned", today: TODAY, lowDay: false, old }), "capture").sticky.text;
    expect(dump).toBe("## Loose ends\n- [ ] Ask Ms Park about the trip\n- [ ] Email Ms Park\n- [ ] History project: Write the title");
  });

  it("the Weekly reset remembers the level the plan was built at, and nothing else does", () => {
    const ps = buildSystem({ plan: plan(), level: "Shared", today: TODAY, lowDay: false });
    expect(part(ps, "reset").sticky.plan?.level).toBe("Shared");
    expect(ps.filter((p) => p.sticky.plan?.level)).toHaveLength(1);
  });

  it("the Weekly reset asks to look over what was put away, only when something was", () => {
    const LOOK = "- [ ] Look over what was put away: bring it back, or let it go";
    expect(part(buildSystem({ plan: plan(), level: "Shared", today: TODAY, lowDay: false }), "reset").sticky.text).not.toContain(LOOK);
    const reset = part(buildSystem({ plan: plan(), level: "Shared", today: TODAY, lowDay: false, putAway: 2 }), "reset").sticky.text;
    // Right after sorting the Brain dump: the same kind of sorting.
    expect(reset.split("\n")[2]).toBe(LOOK);
  });

  it("the Focus block offers 10 minutes on a low day and remembers its usual length", () => {
    const p: Part[] = [{ kind: "focus", task: "Maths sheet", next: "Break", lowDay: "" }];
    const low = buildSystem({ plan: p, level: "Owned", today: TODAY, lowDay: true });
    const timer = low.find((x) => x.sticky.kind === "timer")!.sticky;
    expect(timer.timer?.minutes).toBe(10);
    expect(timer.plan?.minutes).toBe(25);
    expect(part(low, "focus-note").sticky.text).toContain("**This block:** Maths sheet");
  });

  it("merges the old board's countdown events, dropping past ones", () => {
    const old = [
      makeSticky({
        kind: "countdown",
        countdown: makeCountdown([
          { label: "Bio exam", date: "2026-12-19" },
          { label: "Old quiz", date: "2026-12-01" },
        ]),
      }),
    ];
    const ps = buildSystem({ plan: plan(), level: "Owned", today: TODAY, lowDay: false, old });
    expect(part(ps, "deadline").sticky.countdown?.events.map((e) => e.label)).toEqual(["Bio exam", "History project"]);
  });

  it("an old date named like a new deadline isn't listed twice, whatever its date", () => {
    const old = [
      makeSticky({ kind: "countdown", countdown: makeCountdown([{ label: "Start Bio final (due Jan 20)", date: "2027-01-18" }]) }),
    ];
    const p: Part[] = [{ kind: "deadline", label: "Start Bio final", due: "2027-01-20", doDate: "2027-01-18" }];
    expect(
      part(buildSystem({ plan: p, level: "Owned", today: TODAY, lowDay: false, old }), "deadline").sticky.countdown?.events,
    ).toHaveLength(1);
  });

  it("a guessed date lands as no date yet, with the guess taken out of its label", () => {
    const p: Part[] = [{ kind: "deadline", label: "Start English essay (due Jan 8)", due: "2027-01-08", doDate: "" }];
    const events = part(
      buildSystem({ plan: p, level: "Owned", today: TODAY, lowDay: false, unsure: new Set(["start english essay (due jan 8)"]) }),
      "deadline",
    ).sticky.countdown?.events;
    expect(events).toEqual([{ label: "Start English essay", date: "" }]);
  });

  it("an old date the model already wrote as a Deadline isn't listed twice", () => {
    const old = [makeSticky({ kind: "countdown", countdown: makeCountdown([{ label: "Bio final", date: "2027-01-20" }]) })];
    const p: Part[] = [{ kind: "deadline", label: "Bio final", due: "2027-01-20", doDate: "2027-01-18" }];
    expect(part(buildSystem({ plan: p, level: "Carried", today: TODAY, lowDay: false, old }), "deadline").sticky.countdown?.events).toEqual(
      [{ label: "Bio final · due Jan 20", date: "2027-01-18", due: "2027-01-20" }],
    );
  });

  it("no shame words in anything code writes", () => {
    const all = [
      ...Object.values(WHY).flatMap((x) => Object.values(x)),
      ...texts(buildSystem({ plan: plan(), level: "Owned", today: TODAY, lowDay: false })),
    ].join(" ");
    expect(all).not.toMatch(/overdue|late\b|behind|missed|should|must\b(?!-do)|have to|!/i);
  });

  it("plans each sticky about as tall as it renders, footers and wrapped lines included", () => {
    // Measured in Chrome at 1280×800: Today 270px on a rough day (Dec 12); Once a week folded on a rough day, 214px (Dec 13).
    const p: Part[] = [
      {
        kind: "today",
        must: [
          { label: "Open the maths sheet and do question 1", minutes: 10 },
          { label: "Do questions 2 to 4", minutes: 10 },
        ],
        ifTime: [],
        lowDay: "Only the first Must",
        payoff: "",
        tomorrow: "Write the history title",
      },
    ];
    // Rough day on at landing: Today shows its Rough day block and "Show the full list", not the list (270px).
    const ps = buildSystem({ plan: p, level: "Carried", today: TODAY, lowDay: true, rough: true });
    const near = (h: number, rendered: number) => Math.abs(h - rendered) / rendered;
    expect(near(part(ps, "today").sticky.h, 270)).toBeLessThan(0.05);
    expect(near(part(ps, "reset").sticky.h, 214)).toBeLessThan(0.1);
  });

  it("places each Zone in its own band", () => {
    const ps = buildSystem({ plan: plan(), level: "Shared", today: TODAY, lowDay: false });
    const placed = placeInZones(ps, 1440, 900);
    const x = (k: string) => placed.find((s) => s.plan?.part === k)!.x;
    expect(x("today")).toBeLessThan(x("breakdown"));
    expect(x("breakdown")).toBeGreaterThan(45);
    expect(x("capture") < 18 || x("capture") > 75).toBe(true);
    expect(placed.every((s) => s.x >= 0 && s.x <= 95 && s.y >= 0 && s.y <= 95)).toBe(true);
  });

  it("on a phone, fans the System down between the top chrome and the bottom chrome", () => {
    const ps = buildSystem({ plan: plan(), level: "Shared", today: TODAY, lowDay: false });
    const placed = placeInZones(ps, 390, 800, { band: { top: 25, bottom: 75 } });
    expect(Math.min(...placed.map((s) => s.y))).toBeGreaterThanOrEqual(25);
    expect(Math.max(...placed.map((s) => s.y))).toBeLessThanOrEqual(75);
  });

  it("on a phone, fans the System down two columns, every heading showing", () => {
    const ps = buildSystem({ plan: plan(), level: "Shared", today: TODAY, lowDay: false });
    const placed = placeInZones(ps, 390, 800);
    expect(new Set(placed.map((s) => s.x)).size).toBe(2);
    expect(placed.every((s) => s.w * 2 <= 390)).toBe(true);
    for (const x of new Set(placed.map((s) => s.x))) {
      const ys = placed.filter((s) => s.x === x).map((s) => s.y);
      for (let i = 1; i < ys.length; i++) expect((ys[i]! - ys[i - 1]!) * 8).toBeGreaterThanOrEqual(63);
    }
  });
});
