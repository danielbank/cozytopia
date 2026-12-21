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
import { RECORDED_SCENES } from "../scenes";
import { Breakdown, Capture, Deadline, FocusBlock, Reference, Routine, Row, Step, Today, WeeklyReset } from "../planning/primitives";
import { LEVEL_SAY, PLAN_LEVELS } from "../board/model";
import { SNAPSHOT_VERSION } from "./version";
import { PAPER_COLORS } from "../paper";
import { MAX_EXTRA_STICKIES as MAX_EXTRA } from "../makeRoomLink";
import { OPENUI_REPO_URL, OPENUI_URL, THESYS_URL } from "../credits";
import { SHORT_LINK_PATH } from "./shortLink";
import roomSchema from "../roomSchema.json";
import { BED_NAMES, BULBS, PART_NAMES, RANGES } from "../vibeSettings";

const SHORT_LINK_EXAMPLE = `cozytopia.app${SHORT_LINK_PATH}happy-new-year-john-k7f2`;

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

// --- The room's settings and statements (read off the sanitizer's ranges and the room schema) ---

const range = (k: keyof typeof RANGES) => `${RANGES[k][0]}–${RANGES[k][1]}`;

/** The \`vibe\` fields an AI is likely to change, each with its range from the sanitizer. */
const SETTINGS: [string, string][] = [
  [
    "lamps",
    `\`{ "<lamp name>": { "bulb": ${BULBS.map((b) => `"${b}"`).join(" or ")}, "level": ${range("level")} } }\`. \`level\` 0 is off. Both fields are needed for each lamp`,
  ],
  ["steam", `\`{ "<cup name>": ${range("level")} }\`: how much a marked cup steams; 0 is none`],
  ["hour", `${range("hour")}: time of day in the room (13 early afternoon, 21 night). Sets the light outside and how dark the room is`],
  ["rain", `${range("rain")}: rain outside the window`],
  ["snow", `${range("snow")}: snow outside the window`],
  ["cloud", `${range("cloud")}: cloud cover, clear to overcast`],
  ["wind", `${range("wind")}: wind slanting rain and snow, left to right`],
  ["bpm", `${range("bpm")}: the band's tempo`],
  ["parts", `\`{ ${PART_NAMES.map((p) => `"${p}"`).join(", ")} }\`, each true or false: who plays`],
  ["beds", `\`{ ${BED_NAMES.map((b) => `"${b}"`).join(", ")} }\`, each ${range("level")}: ambience under the music (crackle is vinyl)`],
];

const STATEMENTS = ["Scene", "Lamp", "Steam", "Rain", "Snow", "Clouds", "Track", "Player", "Bed"] as const;

interface SchemaProp {
  type?: string;
  enum?: string[];
  minimum?: number;
  maximum?: number;
}

/** \`Lamp(name, bulb?, level? 0–1)\`: what it does. Off the room schema, so it matches what the page reads. */
function statement(name: (typeof STATEMENTS)[number]): string {
  const d = (
    roomSchema as unknown as { $defs: Record<string, { properties: Record<string, SchemaProp>; required?: string[]; description: string }> }
  ).$defs[name]!;
  const required = new Set(d.required);
  const args = Object.entries(d.properties).map(([k, v]) => {
    const opt = required.has(k) ? "" : "?";
    const r = v.minimum !== undefined && v.maximum !== undefined ? ` ${v.minimum}–${v.maximum}` : "";
    return `${k}${opt}${r}`;
  });
  return `- \`${name}(${args.join(", ")})\`: ${d.description}`;
}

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
  - \`{ "program": "<OpenUI Lang>" }\`: a room exactly as Cozytopia wrote it. Pass it back as it came: its picture, lamps and band all hang on it, and a painted room keeps its picture this way.

  Any of them may carry \`"vibe": { … }\`: settings laid over the room (time of day, lamps, weather, tempo). **To change a room, change \`vibe\`**, not the program: see "Changing a room" below.
- \`board\`: the stickies as the page stored them. Opening it **replaces** the student's Board, and they can undo. You may change a sticky's \`text\` (markdown) and its place (\`x\`, \`y\`, \`rotation\`, and its position in the list); keep its other fields as they came. To build a new plan, use \`system\`. See "The board's layout" below.
- \`system\`: a plan as \`System([...])\` text (below). Cozytopia turns it into stickies, as if the student had just planned with it. If both \`board\` and \`system\` are present, \`board\` wins.
- \`level\`: how much the plan carries for the student. One of ${PLAN_LEVELS.map((l) => `\`"${l}"\` ("${LEVEL_SAY[l]}")`).join(", ")}. Default \`"Shared"\`. Only used with \`system\`.
- \`roughDay\`: today's date if the student switched on "Rough day?" (lighter versions of the plan). It only counts on that date.
- \`liked\`: the student's Liked Songs from the Radio. Copy them back exactly as they came; never write or edit one.

A Snapshot with a \`room\` and no \`board\` or \`system\` is a **Room link**: it changes the room and leaves the Board alone. Students send these to friends. It may carry \`stickies\` (each shaped like a \`board\` sticky, a greeting for instance): they're **added** to the friend's Board, never replacing anything. A Vibe or System sticky in it is ignored.

### The board's layout

Each entry in \`board\` is one sticky. Its place on the wall:

- \`x\`, \`y\`: the sticky's top-left corner, in % of the board's width and height from the board's top-left. So a layout fits any screen.
- \`w\`, \`h\`: its size in px at full size, as on a laptop. A narrow screen draws stickies smaller, so stickies that sit apart on a laptop can overlap in a phone or a chat's side panel.
- \`rotation\`: its tilt in degrees, 0 straight.
- Order: later entries are stacked on top of earlier ones.
- The entry with \`"kind": "vibe"\` is the request slip's own record (the room's settings), not a sticky: it isn't drawn on the wall or counted. Keep it as it came.
- The entry with \`"kind": "jam"\` is the student's Jam: keys to play along with the band, and how it sounds. Keep it as it came. You may add one as \`{ "id": "jam", "kind": "jam" }\` (with a place, like any sticky); a Board has at most one, so never add a second.

To organize a board, let Cozytopia do the geometry: it knows the real size. In a chat app, use the connector's \`arrange_board\`, or \`open_room\` with \`"tidy": true\` (see "In a chat app"). In a link, put the stickies in the order you want them laid out and change \`x\` and \`y\`.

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

## Changing a room

A room is its program plus \`vibe\`, settings that win over what the program says. Change a room by setting \`vibe\` fields; leave the program as it came. A field you set stays until you set it again, and a field you leave out keeps the program's value.

| field | what it is |
| --- | --- |
${SETTINGS.map(([k, v]) => `| \`${k}\` | ${v} |`).join("\n")}

For example, "lamp off, and make it night": \`"vibe": { "lamps": { "lamp": { "bulb": "warm", "level": 0 } }, "hour": 21 }\`. Lamp and cup names are the ones in the room's \`Lamp(...)\` and \`Steam(...)\` statements.

**Light painted into the picture.** A lamp's light is drawn over the room's picture, so turning a lamp off removes that light. Some pictures also have a lamp's glow painted in. After dark (hour 20 or later) the room's night shade covers it; by day it stays visible. Say so if the student asks for a lamp off in daylight.

### Reading a room program

A room program is [OpenUI Lang](${OPENUI_URL}), one statement per line, with arguments in order. These statements set what the settings above override (\`?\` marks an optional argument):

${STATEMENTS.map(statement).join("\n")}

A \`Lamp\`'s \`level\` is its brightness: 0 is off and it defaults to 0.8. A lamp the program doesn't name is off until \`vibe\` lights it.

## In a chat app: Cozytopia's connector

In a chat app with Cozytopia's MCP connector (Claude, for one), \`open_room({ snapshot })\` opens the room inside the chat as a widget. To change a room that's open, take whichever route the chat offers:

- **The widget's own tools**, where the chat app lists them for the open widget. They change that room in place (the music keeps playing) and answer with the result:
  - \`update_room\`: lamps, cups, time of day, weather, band, and \`"paused": true\` or \`false\` to pause or play the music once the student has started it with a tap. "Lamp off" is \`{ "lamps": [{ "id": "lamp", "on": false }] }\`; \`"on": true\` brings it back at its earlier brightness. Pass its \`notes\` on to the student.
  - \`arrange_board\`: organizes the stickies in tidy rows at the widget's real size. You choose only the \`order\` (ids side by side to group them).
  - \`move_stickies\`: moves, tilts or restacks stickies by id.
  - \`get_room\`: the room as the student sees it now, with every sticky's id and place, a Snapshot and a link.
- **A fresh \`open_room\`**, everywhere else. The widget keeps the live room in its model context: lamps, settings, every sticky's place, the student's ticks and moves, and a Snapshot and link. Change that Snapshot and call \`open_room\` with it. Add \`"tidy": true\` to organize the stickies. The new copy replaces the old one, which greys out.

To send someone a greeting in a room, call \`make_room_link({ room, greeting })\` once per person. \`room\` is a quick scene id, a Room link or setup link, or a Snapshot; \`greeting\` is one sticky's markdown (sign it: the link carries no name), with an optional \`color\` (${PAPER_COLORS.join(", ")}) and up to ${MAX_EXTRA} more \`stickies\`. It answers with a short link, \`${SHORT_LINK_EXAMPLE}\` (its words from the greeting's first line, or your own \`words\`, plus a random tail), and the long Room link, its length, and whether that's short enough for a QR code. Send the short one: Cozytopia keeps it for at least 60 days after it was last opened, and it always fits a QR code. A card that links to other sites, or that Cozytopia's check refuses, gets no short link, and the answer says why. Only the room and stickies travel: a Snapshot's board, System and Rough day are left behind, and the answer says so. No AI builds anything. To preview the card, call \`open_room\` with the \`snapshot\` it returns.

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
