/**
 * PROTOTYPE (mcp-app branch): the tools the open Embedded Room offers the
 * host's AI. They act on this frame's room in place (the band keeps playing,
 * the Board stays), and each answers with what the room shows afterwards.
 */

import { z } from "zod";
import type { App } from "@modelcontextprotocol/ext-apps";
import { currentSettings, vibeStore } from "@/room/vibe";
import { useRoomStore } from "@/room/store";
import { boardStore } from "@/room/board/store";
import { stickyHeadline } from "@/room/board/model";
import { localDate } from "@/room/board/countdown";
import { roughDayStore } from "@/room/board/roughDay";
import { getEngine } from "@/room/audio";
import { BULBS } from "@/room/throw";
import { writeSnapshot } from "@/share/snapshot";
import { planUpdate, roomState, type Marks } from "../roomControl";

/** The room this frame opened: what get_room's Snapshot is written from. */
let source: { scene: string | null; program: string; title: string } | null = null;
let remembered: Record<string, number> = {};

export function setRoomSource(s: { scene: string | null; program: string; title: string }): void {
  source = s;
  remembered = {};
}

function marks(): Marks {
  const scene = useRoomStore.getState().scene;
  return {
    lamps: Object.fromEntries(Object.entries(scene?.marks ?? {}).map(([id, m]) => [id, { bulb: m.bulb }])),
    cups: Object.keys(scene?.props ?? {}),
  };
}

/** The room as it shows now: settings, and each lamp as the canvas draws it. */
function shown() {
  const state = roomState(currentSettings(), marks());
  const drawn = useRoomStore.getState().lamps;
  const e = getEngine()?.getState();
  return {
    title: source?.title ?? "Your room",
    ...state,
    // What the picture draws, not only what was asked: a lamp is lit only if the canvas lights it.
    lamps: state.lamps.map((l) => ({ ...l, on: (drawn[l.id]?.level ?? 0) > 0.01, level: Math.round((drawn[l.id]?.level ?? 0) * 100) / 100 })),
    music: { ...state.music, playing: !!e?.playing && !e.paused, ...(e?.playing ? {} : { note: "The band hasn't started: the user taps the room to start it." }) },
  };
}

const json = (value: unknown, isError = false) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  structuredContent: value as Record<string, unknown>,
  ...(isError ? { isError: true } : {}),
});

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
  hour: z.number().min(0).max(24).optional().describe("Time of day in the room, 0–24 (13 is early afternoon, 21 is night). Sets the light outside and how dark the room is"),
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
});

export function registerRoomTools(app: App): void {
  app.registerTool(
    "get_room",
    {
      title: "Read the open room",
      description:
        "Read the Cozytopia room open in this widget as it shows right now, including anything the user changed in it: each lamp and steaming cup (with the ids update_room takes, and whether it's on), the time of day, weather, the band, the stickies, and a `snapshot` to keep or hand back later.",
    },
    () => {
      if (!source) return json({ ok: false, error: "The room hasn't opened yet." }, true);
      const now = new Date();
      const snapshot = writeSnapshot({
        scene: source.scene,
        program: source.program,
        hand: vibeStore.getState().hand,
        stickies: boardStore.getState().stickies,
        roughDay: roughDayStore.getState().day,
        today: localDate(now),
        now: now.getTime(),
      });
      const stickies = boardStore.getState().stickies.filter((s) => s.kind !== "vibe").map((s) => stickyHeadline(s));
      return json({ ok: true, room: shown(), stickies, snapshot });
    },
  );

  app.registerTool(
    "update_room",
    {
      title: "Change the open room",
      description: `Change the Cozytopia room open in this widget, in place: the music keeps playing and the stickies stay. Use it for every change to lamps, cups, time of day, weather or the band; one call per request. "Lamp off" is { "lamps": [{ "id": "lamp", "on": false }] }, and "lamp on" is the same with "on": true (it comes back at its earlier brightness). Lamp and cup ids are this room's own: get_room lists them. The answer is the room as it now shows (each lamp's on and level as drawn), what changed, what was already so, and what was refused and why. Pass its "notes" on to the user: they explain what a change can't do, such as light painted into the picture.`,
      inputSchema: updateInput,
    },
    (input) => {
      if (!source) return json({ ok: false, error: "The room hasn't opened yet." }, true);
      const v = vibeStore.getState();
      const plan = planUpdate(input, { program: v.program, hand: v.hand, marks: marks(), remembered });
      remembered = plan.remembered;
      if (plan.changed.length) vibeStore.getState().replaceHand(plan.hand);
      const ok = plan.rejected.length === 0 || plan.changed.length > 0;
      return json(
        {
          ok,
          changed: plan.changed,
          ...(plan.unchanged.length ? { unchanged: plan.unchanged } : {}),
          ...(plan.rejected.length ? { rejected: plan.rejected } : {}),
          ...(plan.notes.length ? { notes: plan.notes } : {}),
          room: shown(),
        },
        !ok,
      );
    },
  );
}
