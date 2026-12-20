/**
 * Patches: after the first room, every request streams back an edit to the
 * current program instead of a whole new one. Only the Patch's *complete*
 * statements are merged into the saved base on each chunk (a half-written
 * statement would replace a working one and break the room), and the whole
 * Patch is merged once the stream ends.
 */

import { mergeStatements, split, tokenize } from "@openuidev/lang-core";
import { localHour } from "./clock";
import { dropMovedId, paintedIn, splitArgs } from "./painted";

/** The Patch up to the last statement a later one has closed. */
export function completePrefix(patch: string): string {
  const stmts = split(tokenize(patch));
  return stmts.length <= 1 ? "" : patch.slice(0, stmts[stmts.length - 1]!.start);
}

/** The program to render: the base with the Patch merged in (only its complete statements while streaming). */
export function mergePatch(base: string, patch: string, streaming: boolean): string {
  return dropMovedId(base, mergeStatements(base, holdPatchedHour(base, streaming ? completePrefix(patch) : patch)));
}

/** The still a program's Scene names, once that argument is fully written. */
function stillOf(program: string): string | null {
  return /\bScene\(\s*"([^"\\]*)"\s*[,)]/.exec(program)?.[1] ?? null;
}

/**
 * A Patch is a new room when it's a different place: the Vibe and hand
 * settings reset. Anything else changes only what it names. With no base yet,
 * everything is a new room.
 *
 * Among bundled rooms, a different place is a Scene naming a different still.
 * A painted room (or a Patch that paints one) is a new place when the answer
 * is a whole room that paints its own Still (it re-declares the root and a
 * `Painted`); a Patch that only re-declares its `still` is a look change in the
 * same place, and keeps the music and Board. A whole room that never paints
 * one ("make it 3am", root and Scene rewritten) stays a Patch, so the room
 * keeps its Still rather than losing it.
 */
export function isNewRoom(base: string, patch: string): boolean {
  const before = stillOf(base);
  const painted = paintedIn(base) !== null;
  if (before === null && !painted) return true;
  const after = stillOf(patch);
  if (after !== null && after !== before) return true;
  return /=\s*Painted\(/.test(patch) && /^\s*root\s*=\s*Room\(/m.test(patch);
}

interface Stmt {
  comp: string;
  args: string[];
  src: string;
}

/** Hours apart on a 24-hour clock (23 and 1 are 2 apart). */
/**
 * While a Patch over a painted room streams, whether it could still turn out
 * to be a new place: it re-declares the root and hasn't painted, and nothing
 * but its root and Scene is complete yet. A whole room writes its `Painted`
 * right after its Scene, so the next statement decides; until then, merging
 * would show the old picture under the new room's title, hour and Lamps.
 */
export function placeUndecided(base: string, patch: string): boolean {
  if (paintedIn(base) === null || /=\s*Painted\(/.test(patch) || !/^\s*root\s*=\s*Room\(/m.test(patch)) return false;
  return [...completePrefix(patch).matchAll(/^\s*([A-Za-z_]\w*)\s*=/gm)].every((m) => m[1] === "root" || m[1] === "scene");
}

const hoursApart = (a: number, b: number) => {
  const d = Math.abs(a - b) % 24;
  return Math.min(d, 24 - d);
};

/**
 * A Patch that sets a time ("fast-forward to dawn") takes the room off its
 * place's live clock: its Scene keeps the new hour and drops the time zone,
 * which would otherwise pull the light back to the place's real time within
 * half a minute. A Scene that only restates the current time there (rewritten
 * for its weather, say) stays live, and so does a new place.
 */
export function holdPatchedHour(base: string, patch: string, now: Date = new Date()): string {
  const before = statements(base);
  return patch
    .split("\n")
    .map((line) => {
      const m = /^\s*([A-Za-z_]\w*)\s*=\s*Scene\((.*)\)\s*$/.exec(line);
      if (!m) return line;
      const old = before.get(m[1]!);
      const args = splitArgs(m[2]!);
      const tz = str(args[3]);
      const hour = Number(args[1]);
      if (old?.comp !== "Scene" || !has(args[3]) || typeof tz !== "string" || !Number.isFinite(hour)) return line;
      if (str(old.args[0]) !== str(args[0]) || old.args[1] === args[1]) return line;
      const live = localHour(tz, now);
      if (live === null || hoursApart(hour, live) <= 1) return line;
      return line.replace(m[2]!, args.slice(0, 3).join(", "));
    })
    .join("\n");
}

/** `name = Component(args)` statements, one per line, by name. */
function statements(program: string): Map<string, Stmt> {
  const out = new Map<string, Stmt>();
  for (const line of program.split("\n")) {
    const m = /^\s*([A-Za-z_]\w*)\s*=\s*([A-Za-z_]\w*)\((.*)\)\s*$/.exec(line);
    if (m) out.set(m[1]!, { comp: m[2]!, args: splitArgs(m[3]!), src: line.trim() });
  }
  return out;
}

const str = (a: string | undefined) => {
  try {
    return typeof a === "string" && a.startsWith('"') ? (JSON.parse(a) as string) : a;
  } catch {
    return a;
  }
};
/** An argument that's actually given (not missing or null). */
const has = (a: string | undefined) => a !== undefined && a !== "" && a !== "null";
const refs = (a: string | undefined) =>
  a?.startsWith("[")
    ? a
        .slice(1, -1)
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean)
    : [];

/** The settings one leaf statement sets. */
function pathsOf(s: Stmt | undefined): string[] {
  switch (s?.comp) {
    case "Rain":
      return ["rain", "wind"];
    case "Snow":
      return ["snow"];
    case "Lamp":
      return [`lamps.${str(s.args[0])}`];
    case "Steam":
      return [`steam.${str(s.args[0])}`];
    case "Player": {
      const part = str(s.args[0]);
      const voice = has(s.args[1])
        ? [part === "keys" ? "keysTone" : part === "bass" ? "bassSound" : part === "drums" ? "kit" : "leadVoice"]
        : [];
      const style = part === "lead" ? [...(has(s.args[2]) ? ["leadTalk"] : []), ...(has(s.args[3]) ? ["leadRoam"] : [])] : [];
      return [`parts.${part}`, ...voice, ...style];
    }
    case "Feel":
      return [
        "swing",
        ...(has(s.args[1]) ? ["laidBack"] : []),
        ...(has(s.args[2]) ? ["bounce"] : []),
        ...(has(s.args[3]) ? ["swingStyle"] : []),
      ];
    case "Intensity":
      return ["intensity", ...(has(s.args[1]) ? ["steady"] : [])];
    // Retired: an old room's Beat keeps only its kit; its Hit rows set nothing.
    case "Beat":
      return has(s.args[2]) ? ["kit"] : [];
    case "Focus":
      return ["focus"];
    case "RoomSound":
      return ["room", ...(has(s.args[1]) ? ["wobble"] : [])];
    case "Bed":
      return [`beds.${str(s.args[0])}`];
    default:
      return [];
  }
}

/**
 * The settings a Patch changes relative to its base (as `SettingPath`s:
 * "bpm", "beds.rain", "lamps.desk"…): new or rewritten leaf statements,
 * a changed hour, song or tempo, and anything dropped from the Scene or
 * Track. Your hand settings for everything else survive the Patch.
 */
export function patchNames(base: string, patch: string): string[] {
  const before = statements(base);
  const out = new Set<string>();
  const dropped = (was: string | undefined, now: string | undefined) => {
    const keep = new Set(refs(now));
    for (const r of refs(was)) if (!keep.has(r)) pathsOf(before.get(r)).forEach((p) => out.add(p));
  };
  for (const [name, s] of statements(patch)) {
    const old = before.get(name);
    if (old?.src === s.src) continue;
    if (s.comp === "Scene") {
      // The hour, or the time zone that drives it (the live clock), changed.
      if (old?.args[1] !== s.args[1] || old?.args[3] !== s.args[3]) out.add("hour");
      dropped(old?.args[2], s.args[2]);
    } else if (s.comp === "Track") {
      if (old?.args[0] !== s.args[0]) out.add("standard");
      if (old?.args[1] !== s.args[1]) out.add("bpm");
      dropped(old?.args[2], s.args[2]);
      dropped(old?.args[3], s.args[3]);
      dropped(old?.args[4], s.args[4]);
    } else pathsOf(s).forEach((p) => out.add(p));
  }
  return [...out];
}

/** The room's own title, from its `Room("…")` root. */
export function roomTitle(program: string): string | null {
  return /\bRoom\(\s*"((?:[^"\\]|\\.)*)"/.exec(program)?.[1]?.slice(0, 120) ?? null;
}

/** A Patch as the model wrote it: its own lines, apart from the merged program, and the room it changes. */
export interface PatchStream {
  base: string;
  text: string;
  streaming: boolean;
}
