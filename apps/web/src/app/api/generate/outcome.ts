/**
 * How a finished reply came out, for its span: the eval suite's deterministic
 * checks, run on the server after the reply has streamed. Kinds only, never
 * text: a span says a room was invalid because of an unresolved ref, not which
 * ref; a plan has an invented date, not which date (see /privacy).
 *
 * Rooms: `valid` as the suite scores it (a Patch is merged into the current
 * program from the request first, as the page does). Planning: whether the
 * turn parsed, what it does next, and the kinds of the suite's hard fails
 * and flags this turn shows. A turn reads the session from the conversation
 * the page sent: the opening message states the mode, path, energy and step
 * cap, and each answer follows a question.
 */

import { inventedFlags, flagKind, toBits } from "@cozytopia/room/planning/flags";
import { TURN_LIMIT } from "@cozytopia/room/planning/session";
import { readTurn, todayOf } from "@cozytopia/room/planning/turn";
import { isNewRoom, mergePatch } from "@cozytopia/room/patch";
import { problemKind, unfenceRoom, validateRoom } from "@cozytopia/room/validate";

/** What goes on the span's metadata. Every value is a flag, a count or a kind. */
export type Outcome = Record<string, boolean | number | string | string[]>;

const PATCH_HEAD = "The room's current program:\n";
const PATCH_ASK = "\n\nThe user's request: ";

/** A room reply: valid or not, why not (a kind), and whether it was a Patch. */
export function roomOutcome(prompt: string, reply: string): Outcome {
  const out = unfenceRoom(reply);
  const at = prompt.startsWith(PATCH_HEAD) ? prompt.indexOf(PATCH_ASK) : -1;
  if (at < 0) return withValidity({ patch: false }, out);
  const base = prompt.slice(PATCH_HEAD.length, at);
  // As the page does: a different place replaces the room; anything else merges.
  if (isNewRoom(base, out)) return withValidity({ patch: true, new_place: true }, out);
  let merged: string;
  try {
    merged = mergePatch(base, out, false);
  } catch {
    return { patch: true, valid: false, reason: "merge" };
  }
  return withValidity({ patch: true }, merged);
}

function withValidity(o: Outcome, program: string): Outcome {
  const v = validateRoom(program);
  return v.ok ? { ...o, valid: true } : { ...o, valid: false, reason: problemKind(v.problems[0]!) };
}

interface Message {
  role: "user" | "assistant";
  content: string;
}

/** The session as the conversation states it. */
function sessionOf(messages: readonly Message[]) {
  const opening = messages[0]?.content ?? "";
  let mode: "tap" | "typed" = /Mode: typed/.test(opening) ? "typed" : "tap";
  // The notes code adds after an answer when the student switches.
  for (const m of messages.slice(1)) {
    if (m.role !== "user") continue;
    if (m.content.includes("The student chose to type")) mode = "typed";
    if (m.content.includes("The student wants buttons")) mode = "tap";
  }
  const low = /Energy today: low/.test(opening);
  const stated = Number(/Step cap: each Step at most (\d+) minutes/.exec(opening)?.[1] ?? Infinity);
  return {
    today: /Today is (\d{4}-\d{2}-\d{2})/.exec(opening)?.[1] ?? "",
    mode,
    short: /Path: short/.test(opening),
    cap: Math.min(stated, mode === "tap" ? (low ? 10 : 15) : Infinity),
    // The dates on their old Board, as the opening lists them.
    boardDays: (/^Their dates.*$/m.exec(opening)?.[0] ?? "").match(/\d{4}-\d{2}-\d{2}/g) ?? [],
  };
}

/** What the student picked or typed, from the answers the page wrote ("Picked: a, b." / Typed: "…"). */
function answersOf(messages: readonly Message[]): string[] {
  const out: string[] = [];
  for (const m of messages.slice(1)) {
    if (m.role !== "user") continue;
    const picked = /^Picked: (.*)\.$/m.exec(m.content)?.[1];
    if (picked) out.push(...picked.split(", "));
    for (const t of m.content.matchAll(/Typed: ("(?:[^"\\]|\\.)*")/g)) {
      try {
        out.push(JSON.parse(t[1]!) as string);
      } catch {
        // Not the page's own quoting: leave it out.
      }
    }
  }
  return out;
}

/** A Planning turn: parsed, what comes next, and the suite's hard-fail and flag kinds it shows. */
export function planningOutcome(messages: readonly Message[], reply: string): Outcome {
  const s = sessionOf(messages);
  const t = readTurn(reply);
  const fails = new Set<string>();
  if (t.problems.length) fails.add("a turn didn't parse");
  const next = t.next?.kind ?? "none";
  if (next === "text" && s.mode === "tap") fails.add("AskText in tap mode");
  const turns = messages.filter((m) => m.role === "assistant").length + 1;
  if (turns > TURN_LIMIT[s.mode]) fails.add("too many turns");
  if (s.short) {
    const kinds = [...messages.filter((m) => m.role === "assistant").map((m) => readTurn(m.content).next?.kind), t.next?.kind];
    const firstCheck = kinds.indexOf("check-today");
    const asked = (firstCheck < 0 ? kinds : kinds.slice(0, firstCheck)).filter((k) => k && k !== "check-today" && k !== "done").length;
    if (asked > 2) fails.add("short path ran long");
  }
  const o: Outcome = { parsed: !t.problems.length, next, turn: turns };
  if (next === "done") {
    const today = todayOf(t.plan);
    if (
      !today ||
      today.must.length < 1 ||
      today.must.length > 3 ||
      today.must.some((m) => m.minutes < 1 || m.minutes > s.cap) ||
      !today.tomorrow
    )
      fails.add("Today not clear");
    o.flags = [...new Set(inventedFlags(t.plan, toBits(answersOf(messages)), s.boardDays, s.today).map(flagKind))];
  }
  o.fails = [...fails];
  return o;
}
