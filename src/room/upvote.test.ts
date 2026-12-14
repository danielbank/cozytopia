import { describe, expect, it } from "vitest";
import { timeLeft, upvoteWords, VOTING_CLOSES } from "./upvote";

const H = 3_600_000;
const before = (ms: number) => upvoteWords(VOTING_CLOSES - ms);

describe("upvoteWords", () => {
  it("closes at Dec 21, 11:59 PM Pacific", () => {
    expect(new Date(VOTING_CLOSES).toLocaleString("en-US", { timeZone: "America/Los_Angeles" })).toBe("12/21/2026, 11:59:00 PM");
  });

  it("is calm with more than three days left", () => {
    const w = upvoteWords(Date.parse("2026-12-14T12:00:00Z"));
    expect(w.stage).toBe("open");
    expect(w.tab).toBe("Upvote");
  });

  it("counts days in the last three", () => {
    expect(before(72 * H).tab).toBe("Upvote · 3 days left");
    expect(before(30 * H).tab).toBe("Upvote · 2 days left");
    expect(before(25 * H).stage).toBe("days");
  });

  it("counts hours on the last day", () => {
    expect(before(24 * H).tab).toBe("Upvote · 24h left");
    expect(before(3.5 * H).tab).toBe("Upvote · 4h left");
  });

  it("counts down to the minute in the last three hours", () => {
    const w = before(2 * H + 14 * 60_000 + 30_000);
    expect(w.stage).toBe("final");
    expect(w.tab).toBe("Upvote · 2h 14m left");
    expect(w.title).toBe("Voting closes in 2h 14m");
  });

  it("looks back once voting has closed, and still links the entry", () => {
    for (const w of [before(0), before(-30 * 24 * H)]) {
      expect(w.stage).toBe("closed");
      expect(w.tab).toBe("Burn The Chat");
      expect(w.body).toMatch(/Voting has closed/);
    }
  });

  it("is the red note in every phase, beside the blue Tip jar and the yellow Share", () => {
    expect(new Set([before(100 * H), before(48 * H), before(12 * H), before(H), before(-H)].map((w) => w.color))).toEqual(new Set(["red"]));
  });
});

describe("countdown", () => {
  it("says how long is left, then nothing once voting has closed", () => {
    expect(upvoteWords(Date.parse("2026-12-14T08:00:00Z")).countdown).toBe("8 days left");
    expect(before(30 * H).countdown).toBe("2 days left");
    expect(before(11.5 * H).countdown).toBe("12h left");
    expect(before(2 * H + 14 * 60_000).countdown).toBe("2h 14m left");
    expect(before(0).countdown).toBeNull();
  });
});

describe("timeLeft", () => {
  it("reads like a clock", () => {
    expect(timeLeft(45 * 60_000)).toBe("45m");
    expect(timeLeft(H)).toBe("1h 0m");
    expect(timeLeft(20_000)).toBe("under a minute");
  });
});
