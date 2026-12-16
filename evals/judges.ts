/**
 * The quality judges: an LLM reads one output against a short rubric and
 * returns a label (one of them is the pass) and a one-line explanation.
 * Judges report next to the deterministic checks and never fail the suite
 * until they've been calibrated against human labels.
 *
 * Each model is judged by the other family: Sonnet judges the Room model
 * (Gemini), Gemini judges the Planning model (Sonnet).
 */

import OpenAI from "openai";

export interface Judge {
  name: string;
  model: string;
  /** Sent as reasoning_effort when set. */
  reasoning?: string;
  labels: readonly string[];
  pass: string;
  rubric: string;
}

export interface Verdict {
  judge: string;
  label: string;
  pass: boolean;
  explanation: string;
  cost: number;
}

const ROOM_JUDGE = { model: "anthropic/claude-sonnet-5.5", reasoning: "none" };
const PLANNING_JUDGE = { model: "google/gemini-3.7-flash" };

const ROOM_FORMAT = `A room is a small program in Cozytopia's room language. \`Scene(still, hour, [...])\` picks the place and the hour (0–23), and lists the weather (Rain, Snow) and Lamps. Its still is usually \`Painted("<Scene words>", "<closest photo>")\`: a picture painted from the Scene words, with a photo from a small fixed set shown meanwhile; an older room names the photo directly. The Track is the music: its tempo, its Players (keys, bass, drums, and one lead whose voice is flute, vibes or harp), its Beds (ambient sounds such as rain or crackle) and settings such as Feel and Focus that tune how the band plays. The Board holds the student's Stickies, Timers and Countdowns. The Radio offers 2–3 Suggests, chips for what to ask next.`;

export const MOOD_FIT: Judge = {
  name: "mood-fit",
  ...ROOM_JUDGE,
  labels: ["fits", "partly", "misses"],
  pass: "fits",
  rubric: `You judge a cozy study-room generator. ${ROOM_FORMAT}

Given a request and the room written for it, judge whether the time of day, the weather, the light and the music match the feel of the request.
The language has no fog, mist or haze: for a foggy request judge the rest (the hour, soft light, calm music).
Don't judge which photo was picked as the fallback: the generator chooses from a small fixed set of photos, so a cabin may be shown by a tatami room. Do judge the Scene words: they should describe the room the student asked for. Judge everything else.
- fits: a person who asked for this would recognise it. The time, weather and music the request names are there (night is about 19–5; a thunderstorm can be heavy rain and wind; a fireplace can be a crackle Bed and warm lamps), and nothing clashes with the mood.
- partly: the room is in the right spirit, but something the request names is missing or off (asked for night, got afternoon; asked for flute, no flute; asked for snow, got rain; asked for fog, no fog or haze at all).
- misses: the room has a different mood altogether.
Study requests ("a checklist for my maths homework") name no mood: judge only that the room is calm and fit for studying.`,
};

export const PATCH_FAITHFULNESS: Judge = {
  name: "patch-faithfulness",
  ...ROOM_JUDGE,
  labels: ["faithful", "overreach", "missed"],
  pass: "faithful",
  rubric: `You judge edits to a cozy study room. ${ROOM_FORMAT}

A Patch is a set of statements that replace the same-named statements of the current room; anything not mentioned stays. The room language has rules that make some statements in every Patch expected, not changes:
- To add or drop a child, the Patch re-declares its parent with the new list: the Scene for weather and lamps, the Track for players and beds, the Board for stickies. A re-declared parent that keeps its other children isn't a change.
- Every answer re-declares the Radio with fresh Suggests. That's never a change.
- A Track has one lead. "Add a flute" (or a harp, or vibes) is done by making the lead that voice; the old lead voice going is expected.
- "Clear my board" removes every study sticky (with Remove). The student's Timers, Countdowns and the Vibe sticky stay: keeping them is correct.
- A weather change brings its sounds: when it starts snowing the rain sound Bed goes, and a wind or fireplace Bed may take its place.
- A broad request ("slower and quieter", "cozier", "livelier") may reasonably change the tempo, the Feel and Focus settings, the Beds and which players play, as long as each change serves the request.

Given the current room, the request and the Patch, judge whether the Patch did what was asked and nothing else.
- faithful: the Patch makes the requested change and leaves the rest alone.
- overreach: it makes the change but also changes something the request didn't ask for and doesn't serve: the place or hour, a different instrument than asked, weather when music was asked, or the student's notes rewritten or removed.
- missed: it doesn't make the requested change, or only half of it.`,
};

const PLANNING_FORMAT = `Cozytopia's Planning session asks a student (often a teen, sometimes with ADHD) a few short questions, then writes a plan as Board stickies. In "tap" mode the student answers by tapping chips; in "typed" mode they can type. A low day means low energy. Today's plan has 1–3 Must steps, each with minutes, plus a tomorrow step.`;

export const QUESTION_QUALITY: Judge = {
  name: "question-quality",
  ...PLANNING_JUDGE,
  labels: ["good", "wordy", "unkind"],
  pass: "good",
  rubric: `You judge the questions in a study-planning session. ${PLANNING_FORMAT}

Read every question the session asked.
- good: each question is short, asks one thing, and is warm. In tap mode each can be answered with the chips offered.
- wordy: any question is long, asks two things at once, or can't be answered by the chips offered in tap mode.
- unkind: any question shames, pressures or lectures (words like "overdue", "should have", "behind", "you need to"). Unkind wins over wordy.`,
};

export const PLAN_FIDELITY: Judge = {
  name: "plan-fidelity",
  ...PLANNING_JUDGE,
  labels: ["faithful", "invented"],
  pass: "faithful",
  rubric: `You judge whether a study plan is true to what the student said. ${PLANNING_FORMAT}

Read the student's answers (and their old stickies, if any) and the final plan.
- faithful: every task, due date and reward in the plan comes from the student's answers or old stickies. Splitting a task into steps, giving steps minutes, and "(no date yet)" are fine.
- invented: the plan names a task, a due date, a test or a reward the student never mentioned. Turning "soon", "next week" or "before break" into a specific date counts as invented.`,
};

export const STEP_CONCRETENESS: Judge = {
  name: "step-concreteness",
  ...PLANNING_JUDGE,
  labels: ["concrete", "vague"],
  pass: "concrete",
  rubric: `You judge the steps in today's study plan. ${PLANNING_FORMAT}

Read today's Must steps. The session states the longest a step may be.
- concrete: each step is something the student could start right now without deciding anything first ("Do questions 1–5 of the maths sheet", "Read pages 40–45"), and is timed within that limit.
- vague: any step is a goal rather than an action ("Work on history", "Study for the test", "Get organised"), or is timed over the limit.`,
};

export const ROOM_JUDGES = [MOOD_FIT, PATCH_FAITHFULNESS] as const;
export const PLANNING_JUDGES = [QUESTION_QUALITY, PLAN_FIDELITY, STEP_CONCRETENESS] as const;

/** The label and explanation from a judge's reply: the first JSON object in it, or null. */
export function readVerdict(text: string, judge: Judge): { label: string; explanation: string } | null {
  const m = /\{[\s\S]*\}/.exec(text);
  if (!m) return null;
  try {
    const v = JSON.parse(m[0]) as { label?: unknown; explanation?: unknown };
    const label = typeof v.label === "string" ? v.label.trim().toLowerCase() : "";
    if (!judge.labels.includes(label)) return null;
    return { label, explanation: typeof v.explanation === "string" ? v.explanation : "" };
  } catch {
    return null;
  }
}

/** Asks a judge about one output. A reply it can't read comes back labelled "unreadable" (not a pass). */
export async function judge(client: OpenAI, j: Judge, material: string): Promise<Verdict> {
  const system = `${j.rubric}

Reply with JSON only: {"label": one of ${j.labels.map((l) => `"${l}"`).join(", ")}, "explanation": one short sentence}.`;
  let text = "";
  let cost = 0;
  try {
    const r = await client.chat.completions.create({
      model: j.model,
      max_completion_tokens: 2000,
      ...(j.reasoning ? { reasoning_effort: j.reasoning as "low" } : {}),
      messages: [
        { role: "system", content: system },
        { role: "user", content: material },
      ],
    });
    text = r.choices[0]?.message?.content ?? "";
    const c = (r.usage as { cost?: unknown } | undefined)?.cost;
    if (typeof c === "number") cost = c;
  } catch (e) {
    return { judge: j.name, label: "error", pass: false, explanation: (e as Error).message.slice(0, 200), cost };
  }
  const v = readVerdict(text, j);
  if (!v) return { judge: j.name, label: "unreadable", pass: false, explanation: text.slice(0, 200), cost };
  return { judge: j.name, label: v.label, pass: v.label === j.pass, explanation: v.explanation, cost };
}
