/**
 * PROTOTYPE (mcp-app branch): changing the open Embedded Room from the chat.
 * The host's AI calls the View's `update_room`; this turns its request into
 * hand settings (the same layer Fine-tune writes), so the room changes in
 * place and the band and Board are untouched. Pure, so it's unit-tested.
 */

import {
  DEFAULT_STEAM,
  LAMP_ON,
  effectiveSettings,
  mergeHand,
  sanitizeHand,
  steamLevel,
  type HandSettings,
  type VibeSettings,
} from "@cozytopia/room/vibeSettings";
import { darknessAt } from "@cozytopia/room/ambience";
import type { Bulb } from "@cozytopia/room/throw";
import type { PartName } from "@cozytopia/music/engine";
import type { BedName } from "@cozytopia/music/beds";

/** What the Still marks: its lamps (with their own Bulb) and its steaming cups. */
export interface Marks {
  lamps: Record<string, { bulb: Bulb }>;
  cups: readonly string[];
}

export interface UpdateInput {
  lamps?: { id: string; on?: boolean; level?: number; bulb?: Bulb }[];
  cups?: { id: string; on?: boolean; level?: number }[];
  hour?: number;
  rain?: number;
  snow?: number;
  cloud?: number;
  wind?: number;
  bpm?: number;
  players?: Partial<Record<PartName, boolean>>;
  beds?: Partial<Record<BedName, number>>;
}

export interface RoomState {
  lamps: { id: string; on: boolean; level: number; bulb: Bulb }[];
  cups: { id: string; steaming: boolean; level: number }[];
  hour: number;
  rain: number;
  snow: number;
  cloud: number;
  wind: number;
  music: { standard: string; bpm: number; players: Record<PartName, boolean>; beds: Record<BedName, number> };
}

const ON = 0.01;
const round = (n: number) => Math.round(n * 100) / 100;

/** The room as it shows now: every lamp and cup the Still marks, and the settings that drive the picture and the band. */
export function roomState(v: VibeSettings, marks: Marks): RoomState {
  return {
    lamps: Object.entries(marks.lamps).map(([id, m]) => {
      const l = v.lamps[id];
      const level = round(l?.level ?? 0);
      return { id, on: level > ON, level, bulb: l?.bulb ?? m.bulb };
    }),
    cups: marks.cups.map((id) => {
      const level = round(steamLevel(v, id));
      return { id, steaming: level > ON, level };
    }),
    hour: round(v.hour),
    rain: round(v.rain),
    snow: round(v.snow),
    cloud: round(v.cloud),
    wind: round(v.wind),
    music: { standard: v.standard, bpm: Math.round(v.bpm), players: { ...v.parts }, beds: { ...v.beds } },
  };
}

export interface Plan {
  /** The hand settings to apply. */
  hand: HandSettings;
  /** Each change made, in words ("lamp off"). */
  changed: string[];
  /** Asked for but already so, in words. */
  unchanged: string[];
  /** Asked for and refused, with why. */
  rejected: string[];
  /** What the user should hear about the result (painted light). */
  notes: string[];
  /** Each lamp's or cup's level before it was switched off, for switching it back on. */
  remembered: Record<string, number>;
}

/** Hand settings without one lamp's (or cup's) override, so the program's own value shows again. */
function without(hand: HandSettings, key: "lamps" | "steam", id: string): HandSettings {
  const group = { ...(hand[key] ?? {}) } as Record<string, unknown>;
  delete group[id];
  const out = { ...hand } as Record<string, unknown>;
  if (Object.keys(group).length) out[key] = group;
  else delete out[key];
  return out as HandSettings;
}

const list = (ids: readonly string[]) => (ids.length ? ids.map((i) => `"${i}"`).join(", ") : "none");

export function planUpdate(
  input: UpdateInput,
  o: { program: VibeSettings; hand: HandSettings; marks: Marks; remembered: Record<string, number> },
): Plan {
  let hand = o.hand;
  const remembered = { ...o.remembered };
  const changed: string[] = [];
  const unchanged: string[] = [];
  const rejected: string[] = [];
  const now = () => effectiveSettings(o.program, hand);

  for (const req of input.lamps ?? []) {
    const mark = Object.hasOwn(o.marks.lamps, req.id) ? o.marks.lamps[req.id] : undefined;
    if (!mark) {
      rejected.push(`lamp "${req.id}": this room has no lamp by that name. Its lamps: ${list(Object.keys(o.marks.lamps))}`);
      continue;
    }
    const was = now().lamps[req.id] ?? { bulb: mark.bulb, level: 0 };
    const key = `lamp:${req.id}`;
    const bulb = req.bulb ?? was.bulb;
    const programmed = o.program.lamps[req.id];
    let level = was.level;
    if (req.level !== undefined) level = req.level;
    else if (req.on === false) level = 0;
    else if (req.on === true && was.level <= ON)
      level = remembered[key] ?? (programmed && programmed.level > ON ? programmed.level : LAMP_ON);
    if (level <= ON && was.level > ON) remembered[key] = was.level;
    if (Math.abs(level - was.level) < 0.005 && bulb === was.bulb) {
      unchanged.push(`lamp "${req.id}" is already ${was.level > ON ? `on at ${round(was.level)}` : "off"}`);
      continue;
    }
    // Back to what the program says: drop the override, so the room's own value governs again.
    hand =
      programmed && Math.abs(programmed.level - level) < 0.005 && programmed.bulb === bulb
        ? without(hand, "lamps", req.id)
        : mergeHand(hand, { lamps: { [req.id]: { bulb, level } } });
    changed.push(`lamp "${req.id}" ${level > ON ? `on at ${round(level)}${bulb !== was.bulb ? `, ${bulb} bulb` : ""}` : "off"}`);
  }

  const cupIds = new Set(o.marks.cups);
  for (const req of input.cups ?? []) {
    if (!cupIds.has(req.id)) {
      rejected.push(`cup "${req.id}": this room has no steaming cup by that name. Its cups: ${list(o.marks.cups)}`);
      continue;
    }
    const was = steamLevel(now(), req.id);
    const key = `cup:${req.id}`;
    let level = was;
    if (req.level !== undefined) level = req.level;
    else if (req.on === false) level = 0;
    else if (req.on === true && was <= ON) level = remembered[key] ?? DEFAULT_STEAM;
    if (level <= ON && was > ON) remembered[key] = was;
    if (Math.abs(level - was) < 0.005) {
      unchanged.push(`cup "${req.id}" is already ${was > ON ? "steaming" : "still"}`);
      continue;
    }
    hand = mergeHand(hand, { steam: { [req.id]: level } });
    changed.push(`cup "${req.id}" ${level > ON ? `steaming at ${round(level)}` : "stopped steaming"}`);
  }

  // Everything else is a plain setting, read by the same sanitizer as a Snapshot's "vibe".
  const rest = sanitizeHand({
    hour: input.hour,
    rain: input.rain,
    snow: input.snow,
    cloud: input.cloud,
    wind: input.wind,
    bpm: input.bpm,
    parts: input.players,
    beds: input.beds,
  });
  const before = now();
  hand = mergeHand(hand, rest);
  const after = now();
  for (const k of ["hour", "rain", "snow", "cloud", "wind", "bpm"] as const) {
    if (rest[k] === undefined) continue;
    (before[k] === after[k] ? unchanged : changed).push(`${k} ${before[k] === after[k] ? "is already" : "now"} ${round(after[k])}`);
  }
  for (const [p, on] of Object.entries(rest.parts ?? {}))
    (before.parts[p as PartName] === on ? unchanged : changed).push(`${p} ${on ? "playing" : "sitting out"}`);
  for (const [b, level] of Object.entries(rest.beds ?? {}))
    (round(before.beds[b as BedName]) === round(level!) ? unchanged : changed).push(`${b} bed at ${round(level!)}`);

  const notes: string[] = [];
  const darkened = (input.lamps ?? []).some((r) => Object.hasOwn(o.marks.lamps, r.id) && (after.lamps[r.id]?.level ?? 0) <= ON);
  if (darkened) {
    notes.push(
      darknessAt(after.hour) < 0.5
        ? `It's daytime in the room (hour ${round(after.hour)}). The lamp's own light is off, but any glow painted into the picture itself stays visible. After dark (hour 20 or later) the room's night shade covers it.`
        : "It's dark in the room, so the night shade now covers the lamp's corner. A very bright glow painted into the picture itself can still show faintly.",
    );
  }
  return { hand, changed, unchanged, rejected, notes, remembered };
}
