import { describe, expect, it } from "vitest";
import { answer, messagesFor, startSession, type SessionState } from "@cozytopia/room/planning/session";
import { RECORDED_SCENES } from "@cozytopia/room/scenes";
import { planningOutcome, roomOutcome } from "./outcome";

const base = RECORDED_SCENES[0]!.program;
const patch = (request: string) => `The room's current program:\n${base}\n\nThe user's request: ${request}`;
const trackLine = base.split("\n").find((l) => /^\s*track\s*=/.test(l))!;
/** The track with a player nothing declares. */
const ghostTrack = trackLine.replace(/^(track\s*=\s*Track\([^[]*\[)/, "$1ghost, ");

describe("roomOutcome", () => {
  it("passes a valid new room", () => {
    expect(roomOutcome("A rainy night in Tokyo", base)).toEqual({ patch: false, valid: true });
  });

  it("names the kind of problem, never the names in it", () => {
    expect(roomOutcome("x", base.replace(trackLine, ghostTrack))).toEqual({ patch: false, valid: false, reason: "unresolved" });
    expect(
      roomOutcome(
        "x",
        base
          .split("\n")
          .filter((l) => !/^scene\s*=/.test(l))
          .join("\n"),
      ),
    ).toEqual({ patch: false, valid: false, reason: "no room" });
    expect(roomOutcome("x", "Sorry, I can't help with that.")).toEqual({ patch: false, valid: false, reason: "no room" });
  });

  it("merges a Patch into the current program first, as the page does", () => {
    expect(roomOutcome(patch("slower"), "```\n" + trackLine + "\n```")).toEqual({ patch: true, valid: true });
    expect(roomOutcome(patch("add a ghost"), ghostTrack)).toEqual({ patch: true, valid: false, reason: "unresolved" });
  });
});

const TODAY = "2026-12-12"; // a Saturday
const ctx = { today: TODAY, timeZone: "UTC", board: "The student's board is empty." };
const ASK = 'root = Turn(q)\nq = Ask("What\'s due?", ["a test", "homework"])';
const PLAN = `root = Done()
plan = System([today, maths, history])
today = Today([m1, m2], [], "Only the first Must", "", "Find 3 sources")
m1 = Step("Open the maths sheet and do question 1", 10)
m2 = Step("Do questions 2 to 5", 40)
maths = Deadline("Maths sheet", "2026-12-15")
history = Deadline("History project", "2027-01-15")`;

const tap = (): SessionState => ({ ...startSession("OK", ["yes", "sort of", "not really"]), mode: "tap" });

describe("planningOutcome", () => {
  it("reads the mode from the conversation: AskText fails in tap mode, not typed", () => {
    const text = 'root = Turn(q)\nq = AskText("What\'s due?", ["maths sheet friday"])';
    expect(planningOutcome(messagesFor(tap(), ctx), text)).toMatchObject({
      parsed: true,
      next: "text",
      turn: 1,
      fails: ["AskText in tap mode"],
    });
    expect(planningOutcome(messagesFor({ ...tap(), mode: "typed" }, ctx), text)).toMatchObject({ fails: [] });
  });

  it("flags a finished plan's kinds: an invented date, a Must over the cap", () => {
    const s = answer(tap(), ASK, { kind: "chips", picked: ["homework"], typed: "maths sheet due Tuesday" });
    const o = planningOutcome(messagesFor(s, ctx), PLAN);
    // The maths date was given (Tuesday); the history one wasn't. 40 minutes is over tap mode's 15.
    expect(o).toEqual({ parsed: true, next: "done", turn: 2, flags: ["date"], fails: ["Today not clear"] });
    expect(JSON.stringify(o)).not.toMatch(/History|maths|2027/i);
  });

  it("counts a turn that doesn't parse", () => {
    expect(planningOutcome(messagesFor(tap(), ctx), "hello there")).toMatchObject({
      parsed: false,
      next: "none",
      fails: ["a turn didn't parse"],
    });
  });
});
