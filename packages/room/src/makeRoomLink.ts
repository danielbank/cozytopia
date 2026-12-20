/**
 * What the `make_room_link` tool does: a room (a quick scene id, a Room link
 * or a Snapshot) plus a greeting for one person, as a short `#s=` Room link.
 * No model, no Blob, no view. The room goes through the same `readSnapshot`
 * a link does, and the link is written by the same `writeRoomLink` Share uses,
 * so only the room, its Vibe and its stickies travel: never a Board, a System
 * or Liked Songs.
 */

import { localDate } from "./board/countdown";
import { DEFAULT_H, DEFAULT_W, MAX_CHARS, freeSpot, makeSticky, newId, type BoardSticky } from "./board/model";
import { RECORDED_SCENES } from "./scenes";
import { PAPER_COLORS, type PaperColor } from "./paper";
import { QR_SCAN_MAX, linkFor, readFragment, readSnapshot, roomLinkFrom, type Snapshot } from "./share/snapshot";

/** The quick scene a Room link falls back to, and the ids a Room link may name: shared with short links. */
export const DEFAULT_SCENE = "kyiv-podil";
export const sceneIds = RECORDED_SCENES.map((s) => s.id);

/** At most this many extra stickies beside the greeting: a card, not a Board, and short enough to scan. */
export const MAX_EXTRA_STICKIES = 6;

/** The board the server lays stickies out on: a laptop's, in px. Places are kept in %, so they hold on any screen. */
const BOARD_W = 1280;
const BOARD_H = 800;

export interface MakeRoomLinkInput {
  /** A quick scene id, a Room link (or setup link) URL, or a Snapshot object. */
  room: string | Record<string, unknown>;
  /** Markdown: the greeting, one sticky. */
  greeting: string;
  /** The greeting's paper; butter by default. */
  color?: PaperColor;
  /** Extra stickies' texts (markdown). */
  stickies?: readonly string[];
}

export type MakeRoomLinkResult =
  | { ok: true; link: string; length: number; scannable: boolean; snapshot: Snapshot; title: string; dropped: string[] }
  | { ok: false; reason: string };

/** The Snapshot a `room` argument names, or why it doesn't name one. */
async function rawRoom(room: MakeRoomLinkInput["room"]): Promise<{ raw: unknown } | { reason: string }> {
  if (typeof room !== "string") return { raw: room };
  const s = room.trim();
  if (sceneIds.includes(s)) return { raw: { v: 1, room: { scene: s } } };
  const hash = /#((?:s|snapshot)=[\s\S]*)$/.exec(s)?.[1];
  if (hash) {
    const raw = await readFragment(hash);
    return raw ? { raw } : { reason: "that link's Snapshot couldn't be read (was it cut short?)" };
  }
  return { reason: `"${s.slice(0, 60)}" isn't a quick scene id or a Cozytopia link. The quick scenes are: ${sceneIds.join(", ")}` };
}

/** What a Snapshot carried that a Room link never does, in words for the reply. */
function droppedFrom(raw: unknown): string[] {
  if (!raw || typeof raw !== "object") return [];
  const r = raw as Record<string, unknown>;
  const out: string[] = [];
  if (r.board !== undefined) out.push("its board (the sender's own stickies)");
  if (r.system !== undefined) out.push("its System (a plan)");
  if (r.level !== undefined) out.push("its plan level");
  if (r.roughDay !== undefined) out.push("its Rough day");
  if (r.liked !== undefined) out.push("its Liked Songs");
  return out;
}

/** A sticky tall enough for its text at the default width, roughly: about 30 characters a line. */
function heightFor(text: string): number {
  const lines = text.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 30)), 0);
  return Math.min(420, Math.max(DEFAULT_H, 56 + lines * 20));
}

/** Where a greeting reads best, clear of the top bar and the pinned notes on a phone (in %). */
const GREETING_SPOT = { x: 30, y: 25 };

const overlaps = (a: Pick<BoardSticky, "x" | "y" | "w" | "h">, b: Pick<BoardSticky, "x" | "y" | "w" | "h">) =>
  a.x < b.x + (b.w / BOARD_W) * 100 &&
  b.x < a.x + (a.w / BOARD_W) * 100 &&
  a.y < b.y + (b.h / BOARD_H) * 100 &&
  b.y < a.y + (a.h / BOARD_H) * 100;

/** New stickies placed clear of those already there, in order: the first at the greeting's spot if it's free. */
function place(existing: readonly BoardSticky[], texts: readonly { text: string; color: PaperColor }[]): BoardSticky[] {
  const out: BoardSticky[] = [];
  for (const { text, color } of texts) {
    const taken = [...existing, ...out];
    const size = { w: DEFAULT_W, h: heightFor(text) };
    const wanted = { ...GREETING_SPOT, ...size };
    const spot = !out.length && !taken.some((s) => overlaps(wanted, s)) ? GREETING_SPOT : freeSpot(taken, BOARD_W, BOARD_H, { size });
    out.push(makeSticky({ id: newId(), text, color, origin: "user", x: spot.x, y: spot.y, ...size }));
  }
  return out;
}

export async function makeRoomLink(
  input: MakeRoomLinkInput,
  { origin, now = Date.now() }: { origin: string; now?: number },
): Promise<MakeRoomLinkResult> {
  const greeting = input.greeting.trim();
  if (!greeting) return { ok: false, reason: "the greeting is empty" };
  const extras = (input.stickies ?? []).map((t) => t.trim()).filter(Boolean);
  if (extras.length > MAX_EXTRA_STICKIES) return { ok: false, reason: `at most ${MAX_EXTRA_STICKIES} extra stickies fit a card` };
  const tooLong = [greeting, ...extras].find((t) => t.length > MAX_CHARS);
  if (tooLong !== undefined) return { ok: false, reason: `a sticky holds at most ${MAX_CHARS} characters` };
  const color = input.color ?? "butter";
  if (!PAPER_COLORS.includes(color)) return { ok: false, reason: `"${color}" isn't a paper colour; use one of ${PAPER_COLORS.join(", ")}` };

  const got = await rawRoom(input.room);
  if ("reason" in got) return { ok: false, reason: got.reason };
  const read = readSnapshot(got.raw, { today: localDate(new Date(now)), now, sceneIds, defaultScene: DEFAULT_SCENE });
  if (!read.ok) return { ok: false, reason: read.reason };
  const o = read.opened;
  if (o.fellBack) return { ok: false, reason: "its room couldn't be read" };
  if (o.room.kind === "prompt")
    return {
      ok: false,
      reason:
        "a {prompt} room needs the model, which this tool doesn't call. Build the room on the site and pass its Room link, or use a quick scene",
    };

  const carried = o.stickies ?? [];
  const added = place(carried, [{ text: greeting, color }, ...extras.map((text) => ({ text, color: "butter" as PaperColor }))]);
  const snapshot = roomLinkFrom(o, [...carried, ...added], now);
  const scene = o.room.kind === "scene" ? o.room.id : null;
  const program = o.room.kind === "program" ? o.room.program : "";
  const link = await linkFor(`${origin.replace(/\/+$/, "")}/`, snapshot);
  const dropped = droppedFrom(got.raw);
  if (o.newer) dropped.push("parts only a newer Cozytopia reads");
  const sceneTitle = scene ? RECORDED_SCENES.find((s) => s.id === scene)?.title : undefined;
  const title = sceneTitle ?? /Room\(\s*"((?:[^"\\]|\\.)*)"/.exec(program)?.[1] ?? "Your room";
  return { ok: true, link, length: link.length, scannable: link.length <= QR_SCAN_MAX, snapshot, title, dropped };
}
