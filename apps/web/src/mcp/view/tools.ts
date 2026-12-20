/**
 * PROTOTYPE (mcp-app branch): the tools the open Embedded Room offers the
 * host's AI, where the host supports app tools. Each acts on this frame's room
 * in place (the band keeps playing) and answers with what the room shows
 * afterwards. Where the host has no app tools, the same live state reaches the
 * AI as model context (see live.ts).
 */

import { z } from "zod";
import type { App } from "@modelcontextprotocol/ext-apps";
import { vibeStore } from "@cozytopia/room/vibe";
import { getEngine } from "@cozytopia/room/audio";
import { boardStore } from "@cozytopia/room/board/store";
import { BULBS } from "@cozytopia/room/throw";
import { planUpdate } from "../roomControl";
import { applyMoves, offBoard, overlaps } from "../boardControl";
import { arrangeHere, boardBox, isSuperseded, liveState, marks, roomOpen, shownBoard, shownRoom } from "./live";

let remembered: Record<string, number> = {};

/** Claude reads a result's text blocks: the JSON goes there. */
const reply = (value: Record<string, unknown>, isError = false) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  structuredContent: value,
  ...(isError ? { isError: true } : {}),
});

/** A copy that isn't the one on screen, or hasn't opened, says where to go instead. */
function unavailable() {
  if (isSuperseded())
    return reply(
      { ok: false, error: "This copy of the room was replaced by a newer one further down the chat. Use the newest copy's tools." },
      true,
    );
  if (!roomOpen()) return reply({ ok: false, error: "The room hasn't opened yet. Try again in a moment." }, true);
  return null;
}

/** Replace the stickies with Undo in the room's own notice, as the Board's Tidy does. */
function moveWithUndo(next: ReturnType<typeof boardStore.getState>["stickies"], msg: string) {
  const before = boardStore.getState().stickies;
  boardStore.setState({ stickies: next });
  boardStore.getState().notify(msg, () => boardStore.setState({ stickies: before }));
}

const level = z.number().min(0).max(1);
const updateInput = z.object({
  lamps: z
    .array(
      z.object({
        id: z.string().describe('A lamp marked in this room, by its id from get_room (often "lamp")'),
        on: z.boolean().optional().describe("false switches it off; true switches it back on at the brightness it had before"),
        level: level.optional().describe("Brightness 0–1; 0 is off. Overrides on"),
        bulb: z.enum(BULBS).optional().describe('"warm", "cool" or "flame" (flickers)'),
      }),
    )
    .optional(),
  cups: z
    .array(
      z.object({
        id: z.string().describe("A steaming cup marked in this room, by its id from get_room"),
        on: z.boolean().optional().describe("false stops the steam; true starts it again"),
        level: level.optional().describe("How much steam 0–1; 0 is none"),
      }),
    )
    .optional(),
  hour: z
    .number()
    .min(0)
    .max(24)
    .optional()
    .describe("Time of day in the room, 0–24 (13 is early afternoon, 21 is night). Sets the light outside and how dark the room is"),
  rain: level.optional().describe("Rain outside the window, 0 none … 1 downpour"),
  snow: level.optional().describe("Snow outside the window, 0–1"),
  cloud: level.optional().describe("Cloud cover, 0 clear … 1 overcast"),
  wind: z.number().min(-1).max(1).optional().describe("Wind slanting the rain and snow, −1 left … 1 right"),
  bpm: z.number().min(56).max(100).optional().describe("The band's tempo"),
  players: z
    .object({ keys: z.boolean(), bass: z.boolean(), drums: z.boolean(), lead: z.boolean() })
    .partial()
    .optional()
    .describe("Who plays: false sits a player out, true brings them back"),
  beds: z
    .object({ rain: level, crackle: level, fireplace: level, wind: level })
    .partial()
    .optional()
    .describe("Ambience under the music, each 0–1 (crackle is vinyl)"),
  paused: z
    .boolean()
    .optional()
    .describe(
      "true pauses the band (and the ambience), false plays it again. Only once the user has started the music here: browsers need their tap first",
    ),
});

const moveInput = z.object({
  moves: z
    .array(
      z.object({
        id: z.string().describe("A sticky's id from get_room"),
        x: z.number().min(0).max(98).optional().describe("Left edge, % of the board's width from its left"),
        y: z.number().min(0).max(98).optional().describe("Top edge, % of the board's height from its top"),
        rotation: z.number().min(-30).max(30).optional().describe("Tilt in degrees; 0 is straight"),
        layer: z.enum(["front", "back"]).optional().describe("Bring it to the front of the stack, or send it to the back"),
      }),
    )
    .min(1),
});

const arrangeInput = z.object({
  order: z
    .array(z.string())
    .optional()
    .describe(
      "Sticky ids in the order to lay them out: left to right, then row by row. Put stickies that belong together next to each other. Stickies left out follow in their current order.",
    ),
});

/** Pause or play the band, which the user must have started here first (a browser needs their tap). */
function pauseBand(paused: boolean, plan: { changed: string[]; unchanged: string[]; rejected: string[] }) {
  const e = getEngine();
  if (!e?.getState().playing) {
    plan.rejected.push(`paused: the music hasn't started here. Ask the user to tap "Tap to start the music" in the room`);
    return;
  }
  if (e.getState().paused === paused) {
    plan.unchanged.push(paused ? "paused: the band was already paused" : "paused: the band was already playing");
    return;
  }
  if (paused) e.pause();
  else e.resume();
  plan.changed.push(paused ? "paused the band" : "the band plays again");
}

export function registerRoomTools(app: App): void {
  app.registerTool(
    "get_room",
    {
      title: "Read the open room",
      description: `Read the Cozytopia room open in this widget as the user sees it now: lamps, cups, weather, band, every sticky's id and place, and a Snapshot and link.
Includes anything the user ticked, moved or changed in the widget. Sticky places: x, y are % of the board from its top-left; w, h are px at full size; z is stacking (1 at the back). "overlapping" and "offBoard" are as drawn in this widget's size.`,
    },
    async () => unavailable() ?? reply({ ok: true, ...(await liveState()) }),
  );

  app.registerTool(
    "update_room",
    {
      title: "Change the open room",
      description: `Change the open Cozytopia room in place (lamps, cups, time of day, weather, band); the music keeps playing unless you pause it ("paused": true; false plays it again). "Lamp off": { "lamps": [{ "id": "lamp", "on": false }] }.
One call per request. "on": true brings a lamp back at its earlier brightness. Lamp and cup ids are this room's own: get_room lists them. The answer is the room as it now shows (each lamp's on and level as drawn), what changed, what was already so, and what was refused and why. Pass its "notes" on to the user: they explain what a change can't do, such as light painted into the picture.`,
      inputSchema: updateInput,
    },
    (input) => {
      const no = unavailable();
      if (no) return no;
      const { paused, ...settings } = input;
      const v = vibeStore.getState();
      const plan = planUpdate(settings, { program: v.program, hand: v.hand, marks: marks(), remembered });
      remembered = plan.remembered;
      if (plan.changed.length) vibeStore.getState().replaceHand(plan.hand);
      if (paused !== undefined) pauseBand(paused, plan);
      const ok = plan.rejected.length === 0 || plan.changed.length > 0;
      return reply(
        {
          ok,
          changed: plan.changed,
          ...(plan.unchanged.length ? { unchanged: plan.unchanged } : {}),
          ...(plan.rejected.length ? { rejected: plan.rejected } : {}),
          ...(plan.notes.length ? { notes: plan.notes } : {}),
          room: shownRoom(),
        },
        !ok,
      );
    },
  );

  app.registerTool(
    "arrange_board",
    {
      title: "Organize the stickies",
      description: `Organize the stickies on the open Cozytopia board: the widget lays them out in tidy rows at its real size, with no overlaps. You choose only the order.
"Organize my stickies" is one call. To group stickies, list their ids side by side in "order" (get_room gives the ids); with no order, the current order is kept. Text, colours, sizes and ticks stay as they are, and the user can undo. The answer gives every sticky's final place and any overlap left.`,
      inputSchema: arrangeInput,
    },
    ({ order }) => {
      const no = unavailable();
      if (no) return no;
      const r = arrangeHere(boardStore.getState().stickies, order ?? []);
      moveWithUndo(r.stickies, "Your AI organized the board.");
      return reply({ ok: true, ...(r.unknown.length ? { unknownIds: r.unknown } : {}), board: shownBoard() });
    },
  );

  app.registerTool(
    "move_stickies",
    {
      title: "Move stickies",
      description: `Move, tilt or restack stickies on the open Cozytopia board by id; only the fields you give change. For a whole tidy layout, use arrange_board instead.
x and y are the sticky's top-left corner in % of the board (get_room gives ids, places and the board's size). The user can undo. The answer gives every sticky's final place, and which overlap or fall off the board as drawn.`,
      inputSchema: moveInput,
    },
    ({ moves }) => {
      const no = unavailable();
      if (no) return no;
      const r = applyMoves(boardStore.getState().stickies, moves);
      if (r.moved.length)
        moveWithUndo(r.stickies, r.moved.length === 1 ? "Your AI moved a sticky." : `Your AI moved ${r.moved.length} stickies.`);
      const box = boardBox();
      const after = boardStore.getState().stickies;
      return reply(
        {
          ok: r.moved.length > 0,
          moved: r.moved,
          ...(r.unknown.length ? { unknownIds: r.unknown } : {}),
          board: { ...shownBoard(), overlapping: overlaps(after, box), offBoard: offBoard(after, box) },
        },
        r.moved.length === 0,
      );
    },
  );
}
