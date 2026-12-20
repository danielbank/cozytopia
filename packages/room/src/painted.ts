/**
 * Painted rooms in the program: `still = Painted("<Scene words>", "<bundled
 * fallback>", "<id>")`, the statement a painted room's Scene refers to
 * (`scene = Scene(still, hour, [...])`). The Scene words are what the server
 * paints from, the fallback is the bundled Still shown while it paints (and if
 * it can't), and the id, once painted, names the Generated Still in the store.
 *
 * Pure text and data helpers: reading the statement, writing an id back into
 * the program, putting a previous Still back, and turning a stored record
 * into the Still the Room canvas draws.
 */

import type { StillRecord } from "./still";
import type { StillAsset } from "./stills";
import { fixtureOf, fixtureThrow, lampMark, tintOf, translucencyOf, type LampMark } from "./throw";

type Poly = [number, number][];

/** A Generated Still's id: 22 URL-safe characters (128 random bits). Anything else reads as no id. */
export const isStillId = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9_-]{22}$/.test(s);

/** A painted room's Still as its statement writes it. */
export interface PaintedStill {
  /** The statement's name (`still`). */
  name: string;
  words: string;
  fallback: string;
  /** Null when it has no valid id yet: then it paints. */
  id: string | null;
}

const PAINTED_LINE = /^(\s*)([A-Za-z_]\w*)(\s*=\s*)Painted\((.*)\)\s*$/;

/** Top-level arguments of a call, split on commas outside strings and brackets. */
export function splitArgs(s: string): string[] {
  const out: string[] = [];
  let depth = 0,
    inStr = false,
    cur = "";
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

const str = (a: string | undefined): string | null => {
  if (typeof a !== "string" || !a.startsWith('"')) return null;
  try {
    const v = JSON.parse(a) as unknown;
    return typeof v === "string" ? v : null;
  } catch {
    return null;
  }
};

/** One `name = Painted(...)` line, read; null if it isn't one (or its words aren't written yet). */
function readLine(line: string): PaintedStill | null {
  const m = PAINTED_LINE.exec(line);
  if (!m) return null;
  const args = splitArgs(m[4]!);
  const words = str(args[0])?.trim();
  const fallback = str(args[1]);
  if (!words || fallback === null) return null;
  const id = str(args[2]);
  return { name: m[2]!, words, fallback, id: isStillId(id) ? id : null };
}

/** The statement a line writes for a painted Still. */
function paintedStatement(p: Omit<PaintedStill, "name">, name = "still"): string {
  const args = [p.words, p.fallback, ...(p.id ? [p.id] : [])].map((a) => JSON.stringify(a));
  return `${name} = Painted(${args.join(", ")})`;
}

/** What the program's Scene names first: a bundled id (a string), a statement (a name), or nothing yet. */
function sceneStill(program: string): { bundled: string } | { ref: string } | null {
  const m = /^\s*[A-Za-z_]\w*\s*=\s*Scene\(\s*(?:"([^"\\]*)"\s*[,)]|([A-Za-z_]\w*)\s*[,)])/m.exec(program);
  if (!m) return null;
  return m[1] !== undefined ? { bundled: m[1] } : { ref: m[2]! };
}

/** The painted Still a program's Scene refers to, if it's a painted room (and that statement is written). */
export function paintedIn(program: string): PaintedStill | null {
  const s = sceneStill(program);
  const ref = s && "ref" in s ? s.ref : null;
  for (const line of program.split("\n")) {
    const p = readLine(line);
    if (p && (ref === null || p.name === ref)) return p;
  }
  return null;
}

/** The time zone a program's Scene gives (its 4th argument), if any. */
export function sceneTimezone(program: string): string | null {
  const m = /^\s*[A-Za-z_]\w*\s*=\s*Scene\((.*)\)\s*$/m.exec(program);
  return m ? str(splitArgs(m[1]!)[3]) : null;
}

/** The bundled Still to show first: the Scene's own, or a painted room's fallback. */
export function placeholderOf(program: string): string | null {
  const s = sceneStill(program);
  if (s && "bundled" in s) return s.bundled;
  return paintedIn(program)?.fallback ?? null;
}

/**
 * Whether a streaming program's Scene is ready to swap in: its statement is
 * complete and, when it refers to a statement for its Still (a painted
 * room's `still`), that one is complete too, so the room never mounts without
 * a Still.
 */
export function sceneReady(program: string): boolean {
  if (!/^\s*scene\s*=.*\n/m.test(program)) return false;
  const s = sceneStill(program);
  if (!s || "bundled" in s) return true;
  return new RegExp(`^\\s*${s.ref}\\s*=.*\\n`, "m").test(program);
}

/**
 * Write known ids back into a program: each `Painted` statement with no valid
 * id whose Scene words were painted (`ids`, by words) gains that id. A Patch
 * that re-declares the Still with the same words but no id keeps it this way.
 */
export function withStillIds(program: string, ids: Readonly<Record<string, string>>): string {
  if (!program.includes("Painted(")) return program;
  let changed = false;
  const out = program.split("\n").map((line) => {
    const p = readLine(line);
    if (!p || p.id) return line;
    const id = ids[p.words];
    if (!id) return line;
    changed = true;
    const indent = PAINTED_LINE.exec(line)![1]!;
    return indent + paintedStatement({ ...p, id }, p.name);
  });
  return changed ? out.join("\n") : program;
}

/**
 * An id belongs to its Scene words. When a Patch re-declares the Still with
 * new words but copies the old id, the id is dropped so the new words paint
 * (else "add a cat" would keep the old picture). Same words keep their id.
 */
export function dropMovedId(base: string, program: string): string {
  const before = paintedIn(base);
  const after = paintedIn(program);
  if (!before?.id || !after || after.id !== before.id || after.words === before.words) return program;
  return replaceStill(program, after.words, { words: after.words, fallback: after.fallback, id: null });
}

/** Replace the painted Still whose Scene words are `words` with `to` (a failed look change puts the previous one back). */
export function replaceStill(program: string, words: string, to: Omit<PaintedStill, "name">): string {
  let changed = false;
  const out = program.split("\n").map((line) => {
    const p = readLine(line);
    if (!p || p.words !== words) return line;
    changed = true;
    const indent = PAINTED_LINE.exec(line)![1]!;
    return indent + paintedStatement(to, p.name);
  });
  return changed ? out.join("\n") : program;
}

// --- A stored record as the Room canvas's Still ---------------------------------------

/** A painted Still's Lamps by name: "lamp", then "lamp2", "lamp3"… in the order they're marked. */
export const lampName = (i: number) => (i === 0 ? "lamp" : `lamp${i + 1}`);
/** A painted Still's cup, which steams by default. */
const CUP = "cup";

/** The Still the Room canvas draws from a Generated Still's record. */
export function paintedAsset(record: StillRecord): StillAsset {
  const m = record.marking;
  const windows = m.windows.map((w) => w.poly as Poly).filter((p) => p.length >= 3);
  const someOpen = m.windows.some((w) => w.open);
  const lamps: Record<string, LampMark> = {};
  m.lamps.forEach((l, i) => {
    const [x, y] = l.emitter;
    const fixture = fixtureOf(l.fixture) ?? "desk";
    const aim = l.aim && fixture !== "candle" ? { toward: l.aim as [number, number] } : {};
    lamps[lampName(i)] = lampMark({
      x,
      y,
      fixture,
      throws: [{ ...fixtureThrow(fixture, x, y), ...aim }],
      ...(l.shade && l.shade.length >= 3 ? { shade: l.shade as Poly } : {}),
      tint: tintOf(l.name),
      translucency: fixture === "candle" ? 1 : translucencyOf(l.name),
    });
  });
  // What stands in front of the glass, and each lampshade, stays dry.
  const dry = [...(m.front ?? []), ...m.lamps.map((l) => l.shade ?? [])].filter((p) => p.length >= 3) as Poly[];
  return {
    still: record.image,
    mask: null,
    view: null,
    windows,
    ...(someOpen ? { glass: m.windows.filter((w) => !w.open).map((w) => w.poly as Poly) } : {}),
    ...(dry.length ? { dry } : {}),
    size: record.size,
    sky: (m.sky ?? []) as Poly[],
    ...(m.paintedSky ? { paintedSky: m.paintedSky } : {}),
    stars: record.stars,
    lamps,
    props: m.cup ? { [CUP]: { x: m.cup[0], y: m.cup[1], kind: "steam" } } : {},
  };
}

/**
 * The painted Still as the Room model sees it in a Patch request, in the
 * shape of the bundled room list: its Scene words, Lamps, cup and time zone.
 */
export function paintedContext(
  p: Pick<PaintedStill, "words">,
  asset: Pick<StillAsset, "lamps" | "props">,
  timezone: string | null,
): string {
  const lamps =
    Object.entries(asset.lamps)
      .map(([n, l]) => `"${n}" (${l.fixture})`)
      .join(", ") || "none";
  const cups = Object.keys(asset.props ?? {}).map((n) => `"${n}"`);
  const steam = cups.length ? ` Steam: ${cups.join(", ")}.` : "";
  const tz = timezone ? ` Time zone: ${timezone}.` : "";
  return `The room's painted Still: "${p.words}". Lamps: ${lamps}.${steam}${tz}`;
}
