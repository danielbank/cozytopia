/**
 * The recipe: the room's program, made readable.
 *
 * The program is shown two ways: a thin tape beside the request slip that
 * shows only the statement being written, and a drawer with the whole
 * program, one statement per row, grouped by what it builds (Scene, Band,
 * Board, Radio). Both read statements through this module: lexed, with long
 * strings folded (a Sticky folds to its first heading and a colour swatch),
 * and, for a Patch, each line marked as changing or adding to the room.
 */

import { PAPER_COLORS, type PaperColor } from "./paper";

// --- Lexing -----------------------------------------------------------------

type TokenKind = "name" | "op" | "comp" | "punct" | "str" | "num" | "ref" | "action" | "text";

export interface Token {
  kind: TokenKind;
  /** What to show (a folded string is shortened, with "…"). */
  text: string;
  /** For a folded string: the whole literal, shown when expanded. */
  full?: string;
  /** For a Sticky's colour: the paper it names. */
  swatch?: PaperColor;
}

/**
 * The tokens of one statement line. A half-written line (still streaming)
 * lexes as far as it goes: an unterminated string is a string.
 */
export function lex(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  let seenOp = false;
  while (i < src.length) {
    const c = src[i]!;
    if (c === " " || c === "\t") {
      i++;
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== '"') j += src[j] === "\\" ? 2 : 1;
      j = Math.min(src.length, j + 1);
      out.push({ kind: "str", text: src.slice(i, j) });
      i = j;
    } else if (/[0-9]/.test(c) || (/[.\-]/.test(c) && /[0-9]/.test(src[i + 1] ?? ""))) {
      let j = i + 1;
      while (j < src.length && /[0-9.]/.test(src[j]!)) j++;
      out.push({ kind: "num", text: src.slice(i, j) });
      i = j;
    } else if (c === "@" || /[A-Za-z_]/.test(c)) {
      let j = i + 1;
      while (j < src.length && /\w/.test(src[j]!)) j++;
      const word = src.slice(i, j);
      const call = src[j] === "(";
      const kind: TokenKind = c === "@" ? "action" : !seenOp ? "name" : call ? "comp" : "ref";
      out.push({ kind, text: word });
      i = j;
    } else if (c === "=") {
      seenOp = true;
      out.push({ kind: "op", text: "=" });
      i++;
    } else if ("()[],".includes(c)) {
      out.push({ kind: "punct", text: c });
      i++;
    } else {
      out.push({ kind: "text", text: c });
      i++;
    }
  }
  return out;
}

// --- Folding ----------------------------------------------------------------

/** Strings longer than this many characters fold, with "…". */
export const FOLD = 32;

/** The text a string literal holds (also for a literal still being written). */
export function decode(literal: string): string {
  const body = literal.replace(/^"/, "").replace(/(?<!\\)"$/, "");
  return body.replace(/\\(.)/g, (_, e: string) => (e === "n" ? "\n" : e === "t" ? "\t" : e));
}

/** A string literal folded to at most `FOLD` characters (its quotes kept). */
export function foldString(literal: string, max = FOLD): { text: string; folded: boolean } {
  const closed = literal.length > 1 && literal.endsWith('"') && !literal.endsWith('\\"');
  const body = literal.slice(1, closed ? -1 : undefined);
  if (body.length <= max) return { text: literal, folded: false };
  // Never end the fold inside an escape.
  let cut = body.slice(0, max).trimEnd();
  if (/(?<!\\)(\\\\)*\\$/.test(cut)) cut = cut.slice(0, -1);
  return { text: `"${cut} …${closed ? '"' : ""}`, folded: true };
}

/** A Sticky's markdown folded to its first heading (or first line): `"## Tonight …"`. */
function foldSticky(literal: string): { text: string; folded: boolean } {
  const closed = literal.length > 1 && literal.endsWith('"') && !literal.endsWith('\\"');
  const text = decode(literal);
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const first = lines.find((l) => /^#{1,6}\s/.test(l)) ?? lines[0] ?? "";
  const head = first.length > FOLD ? `${first.slice(0, FOLD).trimEnd()}` : first;
  const folded = lines.length > 1 || head !== first;
  if (!folded) return foldString(literal);
  const escaped = JSON.stringify(head).slice(1, -1);
  return { text: `"${escaped} …${closed ? '"' : ""}`, folded: true };
}

/**
 * A statement's tokens, folded for reading: long strings shortened (the
 * whole literal kept in `full`), a Sticky's text to its first heading, and
 * its colour given a swatch.
 */
export function foldLine(src: string): Token[] {
  const tokens = lex(src);
  const comp = tokens.find((t) => t.kind === "comp")?.text ?? null;
  let strIndex = 0;
  return tokens.map((t) => {
    if (t.kind !== "str") return t;
    const n = strIndex++;
    if ((comp === "Sticky" || comp === "Timer") && n === 0) {
      const f = comp === "Sticky" ? foldSticky(t.text) : foldString(t.text);
      return f.folded ? { ...t, text: f.text, full: t.text } : t;
    }
    if (comp === "Sticky" && n === 1) {
      const c = decode(t.text);
      return PAPER_COLORS.includes(c as PaperColor) ? { ...t, swatch: c as PaperColor } : t;
    }
    const f = foldString(t.text);
    return f.folded ? { ...t, text: f.text, full: t.text } : t;
  });
}

// --- Statements and groups --------------------------------------------------

type Family = "room" | "scene" | "band" | "board" | "radio";

const FAMILY: Record<string, Family> = {
  Room: "room",
  Scene: "scene",
  Painted: "scene",
  Rain: "scene",
  Snow: "scene",
  Lamp: "scene",
  Steam: "scene",
  Track: "band",
  Player: "band",
  Bed: "band",
  Feel: "band",
  Intensity: "band",
  RoomSound: "band",
  Focus: "band",
  Moment: "band",
  Beat: "band",
  Hit: "band",
  Board: "board",
  Sticky: "board",
  Timer: "board",
  Countdown: "board",
  Event: "board",
  Remove: "board",
  Radio: "radio",
  Suggest: "radio",
};

/** What a component builds; null for one not (yet) known. */
function familyOf(comp: string | null): Family | null {
  return comp ? (FAMILY[comp] ?? null) : null;
}

export interface Statement {
  /** The statement's name (`plan` in `plan = Sticky(…)`), once written. */
  name: string | null;
  comp: string | null;
  family: Family | null;
  src: string;
  /** Finished: a later line follows it, or the stream has ended. */
  complete: boolean;
}

/** One statement per line; the last is still being written while streaming. */
export function readProgram(text: string, streaming: boolean): Statement[] {
  const lines = text.split("\n");
  const out: Statement[] = [];
  lines.forEach((line, i) => {
    const src = line.trim();
    if (!src) return;
    const m = /^([A-Za-z_]\w*)\s*(=\s*([A-Za-z_]\w*)?)?/.exec(src);
    const name = m?.[2] ? m[1]! : null;
    const comp = m?.[3] && src.slice(m[0].length).startsWith("(") ? m[3] : null;
    out.push({ name, comp, family: familyOf(comp), src, complete: !streaming || i < lines.length - 1 });
  });
  return out;
}

const GROUPS: { family: Exclude<Family, "room">; label: string }[] = [
  { family: "scene", label: "Scene" },
  { family: "band", label: "Band" },
  { family: "board", label: "Board" },
  { family: "radio", label: "Radio" },
];

export interface Grouped {
  /** The root `Room(…)` statement, shown above the groups. */
  root: Statement[];
  groups: { family: Exclude<Family, "room">; label: string; statements: Statement[] }[];
  /** Statements whose component isn't written yet. */
  pending: Statement[];
}

/** Statements under Scene · Band · Board · Radio, each group in streaming order; empty groups left out. */
export function groupStatements(statements: readonly Statement[]): Grouped {
  const root = statements.filter((s) => s.family === "room");
  const groups = GROUPS.map((g) => ({ ...g, statements: statements.filter((s) => s.family === g.family) })).filter(
    (g) => g.statements.length > 0,
  );
  const pending = statements.filter((s) => s.family === null);
  return { root, groups, pending };
}

// --- Patches ----------------------------------------------------------------

export type PatchMark = "changed" | "added" | "same";

/**
 * How each line of a Patch touches the room on screen (`base`): it
 * rewrites a statement already there ("changed"), adds a new one
 * ("added"), or repeats one unchanged ("same").
 */
export function markPatch(base: string, patch: string): Map<string, PatchMark> {
  const before = new Map<string, string>();
  for (const s of readProgram(base, false)) if (s.name) before.set(s.name, s.src);
  const out = new Map<string, PatchMark>();
  for (const s of readProgram(patch, false)) {
    if (!s.name) continue;
    const was = before.get(s.name);
    out.set(s.name, was === undefined ? "added" : was === s.src ? "same" : "changed");
  }
  return out;
}

// --- The drawer, remembered -------------------------------------------------

export const RECIPE_KEY = "cozytopia.recipe";

/** `?judge=1` opens the recipe (and remembers it); `?judge=0` closes it; otherwise null. */
export function judgeFromSearch(search: string): boolean | null {
  const v = new URLSearchParams(search).get("judge");
  if (v === null) return null;
  return !["0", "false", "off", "no"].includes(v.trim().toLowerCase());
}

type Store = Pick<Storage, "getItem" | "setItem">;

/** Whether the recipe drawer starts open: the URL wins (and is remembered), then this browser's last choice. */
export function readRecipeOpen(storage: Store | null, search: string): boolean {
  const fromUrl = judgeFromSearch(search);
  if (fromUrl !== null) {
    writeRecipeOpen(storage, fromUrl);
    return fromUrl;
  }
  try {
    return storage?.getItem(RECIPE_KEY) === "open";
  } catch {
    return false;
  }
}

export function writeRecipeOpen(storage: Store | null, open: boolean): void {
  try {
    storage?.setItem(RECIPE_KEY, open ? "open" : "closed");
  } catch {
    // Storage blocked: the choice lasts until the page closes.
  }
}
