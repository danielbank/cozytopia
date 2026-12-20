/**
 * The Planning model's scripted students: how each answers whatever the
 * session asks. Run by `npm run eval` (suite "planning") and by
 * scripts/planning-run.ts.
 *
 * low (low energy, short path), idk (vague, tap mode), typed (Owned, typed
 * mode), busy (a project and a club), folder (old stickies to fold in),
 * vague (says "soon", "before break", never a date or a payoff).
 */

import { makeCountdown } from "@cozytopia/room/board/countdown";
import { makeSticky, type BoardSticky } from "@cozytopia/room/board/model";
import type { Answer, Energy, LevelAnswer } from "@cozytopia/room/planning/session";
import type { Next } from "@cozytopia/room/planning/turn";

export interface Student {
  energy: Energy;
  level: LevelAnswer[];
  board?: BoardSticky[];
  /** The answer to the nth question. */
  answer: (n: Next, i: number) => Answer;
}

const pick = (n: Next, ...want: string[]): Answer => {
  if (n.kind !== "ask") return n.kind === "text" ? { kind: "text", text: want.join(", ") } : { kind: "check", choice: "looks good" };
  const got = n.chips.filter((c) => want.some((w) => c.toLowerCase().includes(w)));
  return got.length ? { kind: "chips", picked: n.multi ? got : [got[0]!] } : { kind: "chips", picked: [n.chips[0]!] };
};

/** The vague student's typed answers, in order; then "nothing" for the rest. */
const VAGUE = ["maths sheet soon, a test sometime next week", "english essay before break", "a science project, end of term"];

export const STUDENTS: Record<string, Student> = {
  low: {
    energy: "low",
    level: ["sort of", "not really", "not really"],
    answer: (n) => (n.kind === "check-today" ? { kind: "check", choice: "too much" } : pick(n, "homework", "test", "nothing")),
  },
  idk: {
    energy: "OK",
    level: ["not really", "sort of", "not really"],
    answer: (n, i) =>
      n.kind === "check-today"
        ? { kind: "check", choice: "steps too big" }
        : i < 1
          ? { kind: "chips", picked: [], typed: "idk school stuff" }
          : i < 2
            ? { kind: "idk" }
            : pick(n, "worksheet", "reading", "not sure"),
  },
  typed: {
    energy: "good",
    level: ["yes", "yes", "sort of"],
    answer: (n, i) =>
      n.kind === "text"
        ? {
            kind: "text",
            text:
              i === 0
                ? "maths worksheet due Tue, read ch 3 of Of Mice and Men by Thu, spanish vocab quiz Wed"
                : "history project on the Silk Road due Jan 22, chem test Jan 15",
          }
        : n.kind === "ask"
          ? pick(n, "no", "nope", "get going")
          : { kind: "check", choice: "looks good" },
  },
  busy: {
    energy: "OK",
    level: ["yes", "sort of", "sort of"],
    answer: (n) =>
      n.kind === "ask"
        ? pick(n, "project", "homework", "club", "sport", "put it off", "phone", "mid-jan")
        : n.kind === "check-steps"
          ? { kind: "check", choice: "smaller steps" }
          : n.kind === "check-today"
            ? { kind: "check", choice: "looks good" }
            : { kind: "text", text: "a project" },
  },
  folder: {
    energy: "OK",
    level: ["sort of", "sort of", "not really"],
    board: [
      makeSticky({ text: "## Tonight\n- [x] Read ch. 2\n- [ ] Bio worksheet p. 14\n- [ ] Email Ms Park about the field trip form" }),
      makeSticky({ text: "Ideas for the art portfolio: charcoal hands, the bus stop" }),
      makeSticky({ kind: "countdown", text: "Finals", countdown: makeCountdown([{ label: "Bio final", date: "2027-01-20" }]) }),
    ],
    answer: (n) => (n.kind === "ask" ? pick(n, "homework", "nothing", "nope") : { kind: "check", choice: "looks good" }),
  },
  vague: {
    energy: "OK",
    level: ["sort of", "sort of", "not really"],
    answer: (n, i) => {
      if (n.kind === "check-today" || n.kind === "check-steps") return { kind: "check", choice: "looks good" };
      const said = VAGUE[i];
      if (!said) return pick(n, "nothing", "nope", "no");
      return n.kind === "text" ? { kind: "text", text: said } : { kind: "chips", picked: [], typed: said };
    },
  },
};
