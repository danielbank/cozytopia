/**
 * The Snapshot: a Room and its Board in a form the student's own AI can keep
 * and hand back, and the setup link that carries one.
 *
 *   { v: 1, room, board? | system? (+ level?) | stickies?, roughDay?, liked? }
 *
 * `room` is one of `{scene}` (a quick scene id), `{prompt}` (Live generation)
 * or `{program}` (OpenUI Lang), each with optional `vibe` hand settings and
 * `look` (where it was panned to on a narrow screen).
 * `board` is the stickies as stored; `system` is OpenUI `System([...])` text of
 * Primitives, written by an agent. If both come, `board` wins. `liked` is this
 * browser's Liked Songs (older Snapshots have none). A Snapshot with a `room`
 * and no `board` or `system` is a Room link: its `stickies` (the Room's own,
 * as stored) join the Board and never replace it. It never carries Liked
 * Songs (any it has are ignored).
 *
 * The page writes `#s=<deflate-raw, base64url>`; the reader also takes
 * `#snapshot=<percent-encoded JSON>` for agents that can't run code.
 *
 * A link is untrusted input: every part goes through the parser or sanitizer
 * the app already trusts, and anything unreadable is dropped, never guessed.
 * Pure (no DOM, no stores), so all of it is unit-tested.
 */

import { createParser, type LibraryJSONSchema } from "@openuidev/lang-core";
// The room language from its JSON schema (kept current by a test), not the client library, so a server route can read Snapshots too.
import roomSchema from "../roomSchema.json";
import { isRecord } from "../isRecord";
import {
  MAX_BYTES,
  MAX_STICKIES,
  PLAN_LEVELS,
  byteLength,
  parseBoard,
  sanitizeSticky,
  type BoardSticky,
  type PlanLevel,
} from "../board/model";
import { pauseTimer, resetTimer, timerPhase } from "../board/timer";
import { isEmptyHand, sanitizeHand, sanitizeLook, type HandSettings, type Look } from "../vibeSettings";
import { readTurn, unfence, type Part } from "../planning/turn";
import { withoutStickies } from "../scenes";
import { likedForSnapshot, readLikedList, type LikedSong } from "../liked";
import { SNAPSHOT_VERSION } from "./version";

/** The longest program or System text a link may carry (a saved live room's own limit). */
const MAX_PROGRAM_CHARS = 20_000;
const MAX_PROMPT_CHARS = 2000;
/** Decoded JSON beyond this is refused (a compressed link could otherwise inflate without bound). */
const MAX_SNAPSHOT_BYTES = 2 * MAX_BYTES;

type SnapshotRoom = ({ scene: string } | { prompt: string } | { program: string }) & { vibe?: HandSettings; look?: number };

/** A Snapshot as written: plain JSON. */
export interface Snapshot {
  v: number;
  room?: SnapshotRoom;
  board?: BoardSticky[];
  system?: string;
  level?: PlanLevel;
  /** The local date Rough day? is on for; it travels only if that's today. */
  roughDay?: string;
  /** Liked Songs, each enough to play it again exactly. */
  liked?: ReturnType<typeof likedForSnapshot>[];
  /** A Room link's stickies: they join the friend's Board, never replacing it. */
  stickies?: BoardSticky[];
}

// --- Writing -----------------------------------------------------------------------

/**
 * Running timers arrive stopped, keeping their time left. A finished one, or
 * one counting past its end, arrives reset.
 */
export function stopTimers(list: readonly BoardSticky[], now: number): BoardSticky[] {
  return list.map((s) => {
    const t = s.timer;
    if (s.kind !== "timer" || !t) return s;
    const phase = timerPhase(t, now);
    if (phase === "running") {
      const paused = pauseTimer(t, now);
      return { ...s, timer: paused.leftMs ? paused : resetTimer(t) };
    }
    if (phase === "done" || phase === "over") return { ...s, timer: resetTimer(t) };
    return s;
  });
}

/** A quick scene's or live room's program with its stickies left out: the Board travels on its own. */
export const roomOnly = withoutStickies;

export interface WriteInput {
  /** The quick scene on screen, unchanged; null for a live room or a changed scene. */
  scene: string | null;
  /** The room's program on screen (used when `scene` is null). */
  program: string;
  hand: HandSettings;
  /** Where the room is panned to; null (or left out) when it frames itself. */
  look?: Look;
  stickies: readonly BoardSticky[];
  /** The day Rough day? is on for, if any. */
  roughDay: string | null;
  today: string;
  now: number;
  /** This browser's Liked Songs. */
  liked?: readonly LikedSong[];
}

function roomOf(input: Pick<WriteInput, "scene" | "program" | "hand" | "look">): SnapshotRoom | undefined {
  const vibe = { ...(isEmptyHand(input.hand) ? {} : { vibe: input.hand }), ...(input.look != null ? { look: input.look } : {}) };
  if (input.scene) return { scene: input.scene, ...vibe };
  const program = roomOnly(input.program).trim();
  return program ? { program, ...vibe } : undefined;
}

/** The Room and Board on screen, as a Snapshot. Temporary stickies are left out; volume, the recipe drawer and the put-away pile never travel. */
export function writeSnapshot(input: WriteInput): Snapshot {
  const board = stopTimers(
    input.stickies.filter((s) => !s.temporary),
    input.now,
  );
  const room = roomOf(input);
  return {
    v: SNAPSHOT_VERSION,
    ...(room ? { room } : {}),
    board,
    ...(input.roughDay && input.roughDay === input.today ? { roughDay: input.roughDay } : {}),
    ...(input.liked?.length ? { liked: input.liked.map(likedForSnapshot) } : {}),
  };
}

/**
 * Whether a quick scene opened from this link comes without its own sample
 * stickies: over a Board or System (it brings its own), or when a Room link
 * carries stickies (the friend gets exactly what the sender ticked).
 */
export const withoutSceneSamples = (o: Pick<Opened, "roomOnly" | "stickies">): boolean => !o.roomOnly || !!o.stickies?.length;

/**
 * The longest link offered as a QR code. Level L tops out at 2,953 bytes, but
 * past about 1,000 characters the code is too dense to scan from a phone
 * screen. A quick scene with a greeting is about 250–350; a live room's
 * program is the heavy part.
 */
export const QR_SCAN_MAX = 1000;

/** A sticky a card can carry: never the Vibe sticky, a System's, or a temporary one (a scene's own, untouched, comes with the scene anyway). */
const carryable = (s: BoardSticky): boolean => s.kind !== "vibe" && !s.plan && !s.temporary;

/**
 * The stickies Share offers to send with a card: every one it could carry,
 * the Room's own first and ticked, the rest unticked. Ticks are never saved,
 * so the stamp sets them afresh each time.
 */
export function cardChoices(list: readonly BoardSticky[], room: string | null): { sticky: BoardSticky; ticked: boolean }[] {
  const all = list.filter(carryable).map((sticky) => ({ sticky, ticked: room !== null && sticky.room === room }));
  return [...all.filter((c) => c.ticked), ...all.filter((c) => !c.ticked)];
}

/**
 * The stickies a Room link carries, as edited and without their stamp: those
 * the sender ticked (`chosen`, by id), or else those stamped with the Room on
 * screen.
 */
function roomStickies(list: readonly BoardSticky[], room: string | null, now: number, chosen?: readonly string[]): BoardSticky[] {
  const pick = chosen ? new Set(chosen) : null;
  const mine = list.filter((s) => carryable(s) && (pick ? pick.has(s.id) : room !== null && s.room === room));
  return stopTimers(mine, now).map((s) => {
    const out = { ...s };
    delete out.room;
    return out;
  });
}

/** A Room link's Snapshot: the room and the stickies chosen for it (by default its own), never the rest of the Board. */
export function writeRoomLink(
  input: Pick<WriteInput, "scene" | "program" | "hand" | "look"> & {
    stickies?: readonly BoardSticky[];
    roomKey?: string | null;
    chosen?: readonly string[];
    now?: number;
  },
): Snapshot {
  const room = roomOf(input);
  const stickies = roomStickies(input.stickies ?? [], input.roomKey ?? null, input.now ?? Date.now(), input.chosen);
  return { v: SNAPSHOT_VERSION, ...(room ? { room } : {}), ...(stickies.length ? { stickies } : {}) };
}

/** The Room link an opened link or Snapshot gives: its room, its Vibe and `stickies` (all carried), nothing else. */
export function roomLinkFrom(o: Pick<Opened, "room" | "vibe" | "look">, stickies: readonly BoardSticky[], now = Date.now()): Snapshot {
  const scene = o.room.kind === "scene" ? o.room.id : null;
  const program = o.room.kind === "program" ? o.room.program : "";
  return writeRoomLink({ scene, program, hand: o.vibe, look: o.look, stickies, chosen: stickies.map((s) => s.id), now });
}

// --- Encoding ----------------------------------------------------------------------

function toBase64url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64url(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  try {
    const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream, limit = Infinity): Promise<Uint8Array | null> {
  const writer = stream.writable.getWriter();
  void writer
    .write(bytes as Uint8Array<ArrayBuffer>)
    .then(() => writer.close())
    .catch(() => {});
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        void reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** The `#s=` value: the Snapshot's JSON, deflated and base64url-encoded. */
export async function encodeSnapshot(snap: Snapshot): Promise<string> {
  const deflated = await pipe(new TextEncoder().encode(JSON.stringify(snap)), new CompressionStream("deflate-raw"));
  return toBase64url(deflated!);
}

/** A setup link (or Room link) for this Snapshot, on the page at `base` (origin plus path). */
export async function linkFor(base: string, snap: Snapshot): Promise<string> {
  return `${base.replace(/#.*$/, "")}#s=${await encodeSnapshot(snap)}`;
}

/** Whether a location hash carries a Snapshot at all. */
export const hasSnapshot = (hash: string) => /^#?(s|snapshot)=/.test(hash);

/**
 * The raw JSON a location hash carries (`#s=` or `#snapshot=`), or null when
 * there's no Snapshot or it can't be decoded. Nothing is validated yet.
 */
export async function readFragment(hash: string): Promise<unknown> {
  const m = /^#?(s|snapshot)=([\s\S]*)$/.exec(hash);
  if (!m) return null;
  let json: string;
  if (m[1] === "s") {
    const bytes = fromBase64url(m[2]!);
    if (!bytes || !bytes.length) return null;
    const inflated = await pipe(bytes, new DecompressionStream("deflate-raw"), MAX_SNAPSHOT_BYTES);
    if (!inflated) return null;
    try {
      json = new TextDecoder("utf-8", { fatal: true }).decode(inflated);
    } catch {
      return null;
    }
  } else {
    try {
      json = decodeURIComponent(m[2]!);
    } catch {
      return null;
    }
    if (byteLength(json) > MAX_SNAPSHOT_BYTES) return null;
  }
  try {
    return JSON.parse(json) as unknown;
  } catch {
    return null;
  }
}

// --- Reading -----------------------------------------------------------------------

/** The room a Snapshot opens. */
type OpenRoom = { kind: "scene"; id: string } | { kind: "prompt"; prompt: string } | { kind: "program"; program: string };

export interface Opened {
  room: OpenRoom;
  vibe: HandSettings;
  /** Where the room was panned to (see `Look`). */
  look: Look;
  /** The room asked for couldn't be opened, so it's the default scene. */
  fellBack: boolean;
  /** Replace the Board outright (with Undo). */
  board?: BoardSticky[];
  /** Land a System, as a Planning session does (with Undo). */
  system?: { plan: Part[]; level: PlanLevel };
  /** Turn Rough day? on (it was on, today). */
  roughDay: boolean;
  /** Written by a newer Cozytopia: only its room was opened. */
  newer: boolean;
  /** Only a room came: the Board is left alone (a Room link). */
  roomOnly: boolean;
  /** A Room link's own stickies: they join the Board (readable ones only). */
  stickies?: BoardSticky[];
  /** A board or System came but couldn't be read, so the Board is left alone. */
  planDropped: boolean;
  /** Liked Songs it carried (readable ones only); they join this browser's. */
  liked?: LikedSong[];
}

export type ReadResult = { ok: true; opened: Opened } | { ok: false; reason: string };

const roomParser = createParser(roomSchema as unknown as LibraryJSONSchema, "Room");

/** A room program the page can render: its root is a Room, and nothing in it fails to parse. */
export function readableProgram(program: string): boolean {
  if (!program.trim() || program.length > MAX_PROGRAM_CHARS) return false;
  try {
    const r = roomParser.parse(program) as { root: { typeName?: string } | null; meta: { errors?: unknown[] } };
    return r.root?.typeName === "Room" && !r.meta.errors?.length;
  } catch {
    return false;
  }
}

/**
 * An agent's System text, read with the Planning parser. Agents may write
 * `root = System([...])`, a bare `System([...])`, or a named System with no root.
 */
export function readSystem(text: string): Part[] {
  if (!text.trim() || text.length > MAX_PROGRAM_CHARS) return [];
  let program = unfence(text);
  if (!/^[ \t]*root\s*=/m.test(program)) {
    const named = /^[ \t]*([A-Za-z_]\w*)\s*=\s*System\(/m.exec(program);
    if (named) program += `\nroot = Turn(turn_next, ${named[1]})\nturn_next = Done()`;
    else if (/^\s*System\(/.test(program)) program = `root = ${program.trimStart()}`;
    else return [];
  }
  try {
    return readTurn(program).plan;
  } catch {
    return [];
  }
}

/**
 * Older versions are upgraded forward here, one step at a time, before
 * reading. There is only version 1 so far.
 */
function upgrade(raw: Record<string, unknown>): Record<string, unknown> {
  return raw;
}

interface ReadOptions {
  /** The device's local date, YYYY-MM-DD. */
  today: string;
  now: number;
  /** The quick scenes this page knows. */
  sceneIds: readonly string[];
  /** Where an unreadable room falls back to. */
  defaultScene: string;
}

function readRoom(raw: unknown, o: ReadOptions): { room: OpenRoom; vibe: HandSettings; look: Look; fellBack: boolean } {
  const fallback = { room: { kind: "scene" as const, id: o.defaultScene }, vibe: {}, look: null, fellBack: true };
  // No room at all isn't a failure: the plan opens in the default scene.
  if (raw === undefined) return { ...fallback, fellBack: false };
  if (!isRecord(raw)) return fallback;
  const vibe = sanitizeHand(raw.vibe);
  // Early links (before it had its own field) carried the pan inside `vibe`.
  const look = sanitizeLook(raw.look ?? (isRecord(raw.vibe) ? raw.vibe.look : undefined));
  if (typeof raw.scene === "string") {
    return o.sceneIds.includes(raw.scene) ? { room: { kind: "scene", id: raw.scene }, vibe, look, fellBack: false } : { ...fallback, vibe };
  }
  if (typeof raw.program === "string") {
    const program = roomOnly(unfence(raw.program)).trim();
    return readableProgram(program) ? { room: { kind: "program", program }, vibe, look, fellBack: false } : { ...fallback, vibe };
  }
  if (typeof raw.prompt === "string" && raw.prompt.trim()) {
    return { room: { kind: "prompt", prompt: raw.prompt.trim().slice(0, MAX_PROMPT_CHARS) }, vibe, look, fellBack: false };
  }
  return { ...fallback, vibe };
}

/**
 * The stickies a `board` brings, or null when it can't be read. The parser
 * drops stickies it can't read and adds a Vibe if none came, so a board whose
 * every sticky was dropped would otherwise wipe the wall down to a lone Vibe.
 */
function readBoard(raw: unknown): BoardSticky[] | null {
  if (!Array.isArray(raw)) return null;
  const board = parseBoard(JSON.stringify({ stickies: raw }));
  if (!board) return null;
  const added = raw.some((x) => isRecord(x) && x.kind === "vibe") ? 0 : 1;
  return raw.length > 0 && board.length - added <= 0 ? null : board;
}

/**
 * A Room link's stickies, each through the sanitizer; anything unreadable, a
 * Vibe sticky, a System's or a repeated id is dropped. Never more than a Board holds.
 */
function readRoomStickies(raw: unknown, now: number): BoardSticky[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: BoardSticky[] = [];
  for (const x of raw.slice(0, MAX_STICKIES)) {
    const s = sanitizeSticky(x);
    if (!s || s.kind === "vibe" || s.plan || seen.has(s.id)) continue;
    seen.add(s.id);
    delete s.room;
    out.push(s);
  }
  return stopTimers(out, now);
}

/** Validate a decoded Snapshot. Nothing in it is trusted until it comes out of here. */
export function readSnapshot(raw: unknown, o: ReadOptions): ReadResult {
  if (!isRecord(raw)) return { ok: false, reason: "not a Snapshot" };
  const v = raw.v;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1) return { ok: false, reason: "no version" };
  const newer = v > SNAPSHOT_VERSION;
  const snap = newer ? raw : upgrade(raw);
  if (newer && !isRecord(snap.room)) return { ok: false, reason: "a newer Snapshot with no room" };

  const { room, vibe, look, fellBack } = readRoom(snap.room, o);
  const opened: Opened = { room, vibe, look, fellBack, roughDay: false, newer, roomOnly: true, planDropped: false };
  if (newer) return { ok: true, opened };
  if (snap.board !== undefined || snap.system !== undefined) opened.planDropped = true;

  // `board` wins over `system`, but only a board that reads: otherwise the System still gets its turn.
  const board = readBoard(snap.board);
  if (board) {
    opened.board = stopTimers(board, o.now);
    opened.roomOnly = false;
  } else if (typeof snap.system === "string") {
    const plan = readSystem(snap.system);
    if (plan.length) {
      const level = PLAN_LEVELS.includes(snap.level as PlanLevel) ? (snap.level as PlanLevel) : "Shared";
      opened.system = { plan, level };
      opened.roomOnly = false;
    }
  }
  if (opened.roomOnly) {
    const stickies = readRoomStickies(snap.stickies, o.now);
    if (stickies.length) opened.stickies = stickies;
  } else {
    opened.planDropped = false;
    opened.roughDay = snap.roughDay === true || snap.roughDay === o.today;
    // Liked Songs come with a whole Snapshot only: a Room link never adds to them.
    const liked = readLikedList(snap.liked);
    if (liked.length) opened.liked = liked;
  }
  return { ok: true, opened };
}
