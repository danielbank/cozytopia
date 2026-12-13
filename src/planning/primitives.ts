/**
 * The Planning session's OpenUI Lang vocabulary.
 *
 * Every model turn is one program: `root = Turn(next, plan)`. `next` is what
 * the Planning pad shows now (a question, a check, or Done), and `plan` is
 * the System so far, as Primitives, so the pad's preview fills in as the
 * student answers. The model writes content only: chips that drive a decision
 * (the checks, energy, the level) are worded by code, and code turns the
 * Primitives into stickies (see `system.ts`).
 *
 * Nothing here renders: the pad parses each turn into data (`turn.ts`).
 * The definitions come from lang-core, not react-lang, so server code (the
 * `/agents` page) can read them; `library.ts` makes them a library.
 */

import { defineComponent } from "@openuidev/lang-core";
import { z } from "zod/v4";

const none = () => null;

export const Step = defineComponent({
  name: "Step",
  description: "One concrete action: a verb and an object (\"Open the maths book to p. 42\"), with a rough length in minutes.",
  props: z.object({
    label: z.string().describe("Verb + object, one short line"),
    minutes: z.number().describe("Rough length in minutes"),
  }),
  component: none,
});

export const Ask = defineComponent({
  name: "Ask",
  description: "A question with 2–4 short tappable answers. The pad adds type-my-own, skip, I don't know and build it now by itself.",
  props: z.object({
    question: z.string().describe("Short and literal, one sentence"),
    chips: z.array(z.string()).describe("2–4 likely answers, a few words each"),
    multi: z.boolean().optional().describe("true when several answers can be picked"),
  }),
  component: none,
});

export const AskText = defineComponent({
  name: "AskText",
  description: "A typed question (typed mode only): a roomy box with 2–3 example answers beneath it that fill the box when tapped.",
  props: z.object({
    question: z.string(),
    examples: z.array(z.string()).describe("2–3 short example answers"),
  }),
  component: none,
});

export const CheckToday = defineComponent({
  name: "CheckToday",
  description: "Shows the plan's Today and asks if it looks doable. The pad words the answers.",
  props: z.object({}),
  component: none,
});

export const CheckSteps = defineComponent({
  name: "CheckSteps",
  description: "Shows one Breakdown from the plan, by its project name, and asks if the steps look doable. The pad words the answers.",
  props: z.object({ project: z.string().describe("The Breakdown's project, exactly as written in the plan") }),
  component: none,
});

export const Done = defineComponent({
  name: "Done",
  description: "Today is clear (or the turn limit is reached): the plan is final.",
  props: z.object({}),
  component: none,
});

export const Today = defineComponent({
  name: "Today",
  description: "Today's list: 1–3 Musts, 0–2 If-there's-time, a low-day line, an optional payoff and tomorrow's first step.",
  props: z.object({
    must: z.array(z.nullable(Step.ref)).describe("1–3 Steps you could start now"),
    ifTime: z.array(z.nullable(Step.ref)).describe("0–2 Steps"),
    lowDay: z.string().describe("What's enough on a rough day, e.g. \"Only the first Must\""),
    payoff: z.string().optional().describe("Something the student enjoys after the Musts, in their words, or \"\""),
    tomorrow: z.string().optional().describe("Tomorrow's first step, or \"\""),
  }),
  component: none,
});

export const Deadline = defineComponent({
  name: "Deadline",
  description: "A thing that's due: a test, a project, an event. Dates are YYYY-MM-DD; \"\" when the student gave no date.",
  props: z.object({
    label: z.string(),
    due: z.string().describe("YYYY-MM-DD, or \"\" with no date given"),
    doDate: z.string().optional().describe("YYYY-MM-DD: when to start its next step, at least 2 days before due"),
  }),
  component: none,
});

export const Breakdown = defineComponent({
  name: "Breakdown",
  description: "A project split into 3–7 Steps. The first is an if-then starter (\"When I get home Monday, I open the doc and write the title\").",
  props: z.object({
    project: z.string(),
    steps: z.array(z.nullable(Step.ref)),
  }),
  component: none,
});

export const FocusBlock = defineComponent({
  name: "FocusBlock",
  description: "A timed block on one task, with what comes next.",
  props: z.object({
    task: z.string().describe("The one task for the block"),
    next: z.string().describe("What comes after it"),
    lowDay: z.string().optional(),
  }),
  component: none,
});

export const Routine = defineComponent({
  name: "Routine",
  description: "A short checklist for a moment that repeats (after school, packing the bag), with a low-day version.",
  props: z.object({
    name: z.string(),
    steps: z.array(z.string()).describe("3–6 short steps"),
    lowDay: z.string(),
  }),
  component: none,
});

export const Row = defineComponent({
  name: "Row",
  description: "One row of a Reference table.",
  props: z.object({ label: z.string(), value: z.string() }),
  component: none,
});

export const Reference = defineComponent({
  name: "Reference",
  description: "A small table of things to look up (classes, rooms, where work is handed in). Never passwords.",
  props: z.object({
    title: z.string(),
    rows: z.array(z.nullable(Row.ref)).describe("At most 8"),
  }),
  component: none,
});

export const Capture = defineComponent({
  name: "Capture",
  description: "The Brain dump: loose things to sort later, one line each.",
  props: z.object({ items: z.array(z.string()) }),
  component: none,
});

export const WeeklyReset = defineComponent({
  name: "WeeklyReset",
  description: "The weekly fresh start. Code writes its steps.",
  props: z.object({}),
  component: none,
});

const PART = z.union([Today.ref, Deadline.ref, Breakdown.ref, FocusBlock.ref, Routine.ref, Reference.ref, Capture.ref, WeeklyReset.ref]);

export const System = defineComponent({
  name: "System",
  description: "The student's plan so far, as Primitives. Only what the answers support.",
  props: z.object({ parts: z.array(z.nullable(PART)) }),
  component: none,
});

export const Turn = defineComponent({
  name: "Turn",
  description: "One turn: what the pad shows next, and the plan so far.",
  props: z.object({
    next: z.nullable(z.union([Ask.ref, AskText.ref, CheckToday.ref, CheckSteps.ref, Done.ref])),
    plan: z.nullable(System.ref).optional(),
  }),
  component: none,
});

