/**
 * The page for AIs: how to read a Snapshot, how to write a minimal one, the
 * two link forms, and the quick-scene ids. One markdown source serves
 * `/agents` (rendered), `/agents.md` and `/llms.txt` (plain text).
 *
 * The Primitive reference is read off the Planning library itself, and the
 * scene list off the Recorded scenes, so the page can't drift from what
 * the reader accepts.
 */

import { z } from "zod/v4";
import { RECORDED_SCENES } from "@/room/scenes";
import { Breakdown, Capture, Deadline, FocusBlock, Reference, Routine, Row, Step, Today, WeeklyReset } from "@/planning/primitives";
import { LEVEL_SAY, PLAN_LEVELS } from "@/room/board/model";
import { SNAPSHOT_VERSION } from "./version";
import { OPENUI_REPO_URL, OPENUI_URL, THESYS_URL } from "@/room/credits";

interface Defined {
  name: string;
  description: string;
  props: z.ZodObject;
}

const PRIMITIVES = [Today, Deadline, Breakdown, FocusBlock, Routine, Reference, Capture, WeeklyReset] as unknown as Defined[];
const PARTS = [Step, Row] as unknown as Defined[];

/** One argument's type, in a few words. */
function typeOf(t: z.ZodType): string {
  if (t instanceof z.ZodOptional || t instanceof z.ZodNullable) return typeOf(t.unwrap() as z.ZodType);
  if (t instanceof z.ZodString) return "string";
  if (t instanceof z.ZodNumber) return "number";
  if (t instanceof z.ZodArray) {
    const inner = typeOf(t.element as z.ZodType);
    return `[${inner}, …]`;
  }
  // A reference to another component (Step, Row).
  const name = [...PARTS].find((p) => (p as unknown as { ref: unknown }).ref === t)?.name;
  return name ?? "value";
}

/** `Today(must, ifTime, lowDay, payoff?, tomorrow?)` and a line per argument. */
function signature(c: Defined): string {
  const args = Object.entries(c.props.shape) as [string, z.ZodType][];
  const head = `\`${c.name}(${args.map(([k, v]) => (v.safeParse(undefined).success ? `${k}?` : k)).join(", ")})\``;
  const lines = args.map(([k, v]) => `  - \`${k}\` (${typeOf(v)})${v.description ? `: ${v.description}` : ""}`);
  return [`- ${head}: ${c.description}`, ...lines].join("\n");
}

const EXAMPLE_SYSTEM = `root = System([today, essay, steps, dump])
today = Today([Step("Bio lab: fill in the results table", 20), Step("Read chapter 7", 15)], [], "Just the table", "Tea and an episode", "")
essay = Deadline("History essay", "2026-12-18", "2026-12-15")
steps = Breakdown("History essay", [Step("When I sit down after dinner, I open the doc and write the title", 5), Step("List three sources", 15), Step("Write the intro", 25)])
dump = Capture(["buy index cards", "ask Sam about the lab partner"])`;

const EXAMPLE = {
  v: SNAPSHOT_VERSION,
  room: { scene: RECORDED_SCENES[0]!.id },
  system: EXAMPLE_SYSTEM,
  level: "Shared",
};

/** The page as markdown. `origin` is where Cozytopia is served, e.g. `https://cozytopia.app`. */
export function agentsDoc(origin: string): string {
  const site = origin.replace(/\/+$/, "");
  const readable = `${site}/#snapshot=${encodeURIComponent(JSON.stringify(EXAMPLE))}`;
  return `# Cozytopia for AIs

Cozytopia (${site}) is a lo-fi study room in the browser: a picture of a cozy place with live weather and lamps, music made on the fly, and the student's study plan on sticky notes (the **Board**). Each room is a small program in [OpenUI Lang](${OPENUI_URL}), written live by a model and drawn as it streams in.

There are no accounts. The Board lives in the student's browser, and **you are the long-term memory**: a student gives you a **Snapshot** of their room and plan, and later you hand it back as a **setup link** they open. You can also write a new plan for them from a conversation.

## What a student pastes to you

When a student taps **Copy for your AI**, they paste a message with:

- a setup link (\`${site}/#s=…\`), which is the whole room and Board, compressed;
- the same Snapshot as a readable JSON block;
- a link to this page.

Keep the whole message. When they ask for their room back, give them the link exactly as it was. If you changed the plan, write a new link (see "Writing a link").

## The Snapshot

A JSON object. Unknown fields are ignored.

\`\`\`
{ "v": ${SNAPSHOT_VERSION}, "room": …, "board": […] | "system": "…", "level": "…", "roughDay": "YYYY-MM-DD" }
\`\`\`

- \`v\` (required): the version, now \`${SNAPSHOT_VERSION}\`.
- \`room\`: the place and its music. One of:
  - \`{ "scene": "<id>" }\`: a quick scene from the list below. The simplest and safest choice.
  - \`{ "prompt": "<words>" }\`: a room described in words (up to 2000 characters), built live by Cozytopia's own model. The room gets its own painted picture, which can take up to half a minute; a nearby picture shows meanwhile. If live building is busy, the default scene opens instead.
  - \`{ "program": "<OpenUI Lang>" }\`: a room exactly as Cozytopia wrote it. Copy it back unchanged; don't write one by hand. A painted room's picture is kept while it's being opened: copy the program back unchanged and the same picture returns.

  Any of them may carry \`"vibe": { … }\`, the student's own settings (time of day, rain, tempo…). Keep it as it is.
- \`board\`: the stickies exactly as the page stored them. Opening it **replaces** the student's Board, and they can undo. Edit a sticky's \`text\` (markdown) if you like; keep every other field as it is, and don't invent new stickies here. To build a new plan, use \`system\`.
- \`system\`: a plan as \`System([...])\` text (below). Cozytopia turns it into stickies, as if the student had just planned with it. If both \`board\` and \`system\` are present, \`board\` wins.
- \`level\`: how much the plan carries for the student. One of ${PLAN_LEVELS.map((l) => `\`"${l}"\` ("${LEVEL_SAY[l]}")`).join(", ")}. Default \`"Shared"\`. Only used with \`system\`.
- \`roughDay\`: today's date if the student switched on "Rough day?" (lighter versions of the plan). It only counts on that date.
- \`liked\`: the student's Liked Songs from the Radio. Copy them back exactly as they came; never write or edit one.

A Snapshot with only \`room\` is a **Room link**: it changes the room and leaves the Board alone. Students send these to friends.

## Writing a minimal Snapshot

You don't need a \`board\`. A \`room\` and a \`system\` are enough:

\`\`\`json
${JSON.stringify(EXAMPLE, null, 2)}
\`\`\`

When it opens, the student's old stickies are folded in (open to-dos go to Loose ends) and they can undo.

### \`System([...])\`

\`System\` text is [OpenUI Lang](${OPENUI_URL}): one statement per line, \`name = Component(arguments…)\`, with arguments in order. The first line is \`root = System([...])\`, listing the parts by name. Strings are in double quotes; lists in square brackets. Dates are \`YYYY-MM-DD\`; use \`""\` for a date the student didn't give, and never guess one.

The parts (Primitives) a System can hold:

${PRIMITIVES.map(signature).join("\n")}

Inside them:

${PARTS.map(signature).join("\n")}

Only write what the student actually told you. Keep Today short: one to three must-dos they could start now.

## Writing a link

Two forms; the page reads both.

- \`${site}/#snapshot=<JSON, percent-encoded>\`: write this one. Take the Snapshot's JSON and percent-encode it (as \`encodeURIComponent\` does). For example, the Snapshot above is:

  ${readable}

- \`${site}/#s=<…>\`: what the page writes. It's the JSON compressed with raw DEFLATE and encoded as base64url. Write it only if you can run code; otherwise use \`#snapshot=\`.

Everything after \`#\` stays in the browser and is never sent to a server. If a chat app breaks a long link, give the student the readable JSON too.

A link opens straight into the room, with a bar to start the music, undo, and see what changed. Anything that can't be read is left out and the bar says so: a scene id that doesn't exist opens the default scene, and a System that can't be read leaves the Board as it was.

## In the student's own browser: \`window.cozytopia\`

If you can run JavaScript in the open Cozytopia tab (Claude in Chrome can), you don't need links: the page has an in-page API. Every call returns a Promise. \`window.cozytopia.help()\` repeats this section.

- \`snapshot()\`: the room and Board as a Snapshot, exactly what "Copy for your AI" gives.
- \`summary()\`: the Board in words, with today's date.
- \`open(snapshot)\`: open a Snapshot (an object or JSON text) as a setup link would. To change one thing, such as ticking a to-do or rewording a sticky, read \`snapshot()\`, change it and \`open\` it again. If its \`room\` is the one on screen, the room keeps playing and only the Board and settings change; running timers keep running. Resolves to \`{ ok: true, changed: [...] }\`, one line per sticky that's new or changed.
- \`request(text)\`: ask for a change in words, through the request slip, as if the student typed it ("make it rain and add a flute"). The slip shows it "from your AI". Resolves once the room is built, to \`{ ok: true, room: "patch" | "new-room", summary }\`.

The student always sees what you did. After \`open\`, a bar says "Your AI changed your room", with **What changed?** and **Undo**. Undo puts back the Board from before your first change, however many you made, until the student dismisses the bar.

A write that can't go ahead changes nothing and resolves to \`{ ok: false, reason, detail?, errors? }\`:

- \`"busy"\`: the student is in the middle of something (a room building, the Planning pad open, writing in a sticky). Wait a little and try again.
- \`"invalid"\`: the Snapshot or request didn't read; \`errors\` says why. Unlike a link, an unknown scene id or a \`board\`/\`system\` that can't be read is refused rather than skipped.
- \`"resting"\`: Cozytopia's room-building AI is resting for now. \`open\` still works.
- \`"failed"\`: the request didn't get through; \`detail\` says why.

## Quick scenes

| id | room |
| --- | --- |
${RECORDED_SCENES.map((s) => `| \`${s.id}\` | ${s.title}: ${s.blurb} |`).join("\n")}

## Credits

- Instrument samples: VS Chamber Orchestra: Community Edition by Versilian Studios (Sam Gossner) and Ivy Audio (Simon Dalzell), Karoryfer Samples (Sneakybass, Pastabass), and Osiris Piano by Karoryfer Samples and Versilian Studios, all CC0, credited with thanks. Rhodes samples from [jRhodes3d](https://github.com/sfzinstruments/jlearman.jRhodes3d) by Jeff Learman, CC BY 4.0, trimmed and re-encoded.
- Ambience: Joseph Sardin (BigSoundBank) and yfjesse (Freesound), CC0.
- Thanks to [Thesys](${THESYS_URL}), who made [OpenUI](${OPENUI_URL}) ([on GitHub](${OPENUI_REPO_URL})) and sponsor Burn The Chat. Every Cozytopia room, and every plan, is a small OpenUI Lang program.
`;
}
