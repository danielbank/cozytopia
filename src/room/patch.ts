/**
 * Patches: after the first room, every request streams back an edit to the
 * current program instead of a whole new one. Only the Patch's *complete*
 * statements are merged into the saved base on each chunk (a half-written
 * statement would replace a working one and break the room), and the whole
 * Patch is merged once the stream ends.
 */

import { mergeStatements, split, tokenize } from "@openuidev/lang-core";

/** The Patch up to the last statement a later one has closed. */
export function completePrefix(patch: string): string {
  const stmts = split(tokenize(patch));
  return stmts.length <= 1 ? "" : patch.slice(0, stmts[stmts.length - 1]!.start);
}

/** The program to render: the base with the Patch merged in (only its complete statements while streaming). */
export function mergePatch(base: string, patch: string, streaming: boolean): string {
  return mergeStatements(base, streaming ? completePrefix(patch) : patch);
}

/** The still a program's Scene names, once that argument is fully written. */
export function stillOf(program: string): string | null {
  return /\bScene\(\s*"([^"\\]*)"\s*[,)]/.exec(program)?.[1] ?? null;
}

/**
 * A Patch is a new room when its Scene names a different still (a different
 * place): the Vibe and hand settings reset. Anything else changes only what
 * it names. With no base yet, everything is a new room.
 */
export function isNewRoom(base: string, patch: string): boolean {
  const before = stillOf(base);
  if (before === null) return true;
  const after = stillOf(patch);
  return after !== null && after !== before;
}

interface Stmt {
  comp: string;
  args: string[];
  src: string;
}

/** Top-level arguments of a call, split on commas outside strings and brackets. */
export function splitArgs(s: string): string[] {
  const out: string[] = [];
  let depth = 0, inStr = false, cur = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (inStr) {
      cur += c;
      if (c === "\\") cur += s[++i] ?? "";
      else if (c === '"') inStr = false;
    } else if (c === '"') {
      inStr = true;
      cur += c;
    } else if (c === "[" || c === "(") {
      depth++;
      cur += c;
    } else if (c === "]" || c === ")") {
      depth--;
      cur += c;
    } else if (c === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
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
const refs = (a: string | undefined) => (a?.startsWith("[") ? a.slice(1, -1).split(",").map((x) => x.trim()).filter(Boolean) : []);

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
      const voice = has(s.args[1]) ? [part === "keys" ? "keysTone" : part === "bass" ? "bassSound" : "leadVoice"] : [];
      const style = part === "lead" ? [...(has(s.args[2]) ? ["leadTalk"] : []), ...(has(s.args[3]) ? ["leadRoam"] : [])] : [];
      return [`parts.${part}`, ...voice, ...style];
    }
    case "Feel":
      return ["swing", ...(has(s.args[1]) ? ["laidBack"] : [])];
    case "Intensity":
      return ["intensity", ...(has(s.args[1]) ? ["steady"] : [])];
    case "Beat":
      return ["beat", ...(has(s.args[2]) ? ["kit"] : [])];
    case "Hit":
      return ["beat"];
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
