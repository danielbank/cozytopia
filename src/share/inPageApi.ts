/**
 * The In-page API, `window.cozytopia`: the door for an AI working in the
 * student's own browser (Claude in Chrome runs JavaScript in the page).
 *
 * It reads what Share reads and writes only the ways the student does: `open`
 * lands a Snapshot like a setup link (the bar says "Your AI changed your
 * room", with Undo and What changed?), and `request` goes through the request
 * slip, labelled "from your AI". A write refuses while the student is busy.
 * Anything that can run script in the page can already reach localStorage, so
 * there's no permission step.
 */

import { boardContext } from "@/room/board/delivery";
import { boardStore } from "@/room/board/store";
import { localDate } from "@/room/board/countdown";
import { MAX_CHARS, stickyHeadline, type BoardSticky } from "@/room/board/model";
import { currentSnapshot } from "./current";
import { fromBefore, landingChange, loadPending } from "./landing";
import { readSnapshot, type Opened } from "./snapshot";

/** What the page lends the API while it's mounted. */
export interface PageHandlers {
  sceneIds: readonly string[];
  /** Why a write has to wait (a room building, the Planning pad open, a sticky being written in), or null. */
  busy(): string | null;
  /** Land a Snapshot the way a setup link does, leaving the room alone if it's the one on screen. */
  open(o: Opened): void;
  /** Send a request through the slip; settles once the room is built. */
  request(text: string): Promise<{ outcome: "patch" | "new-room" | "failed" | "busy"; error?: string | null }>;
}

type Refusal = { ok: false; reason: "busy" | "invalid" | "resting" | "failed" | "not-ready"; detail?: string; errors?: string[] };

/**
 * `open` answers once the wall has settled: a System starts landing once the
 * room's chrome is up (600 ms), then its stickies arrive one by one. Settled is
 * no change for `QUIET_MS`, after at least `FIRST_MS`, and at most `MAX_MS`.
 */
const FIRST_MS = 800;
const QUIET_MS = 600;
const MAX_MS = 10_000;

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function settled(): Promise<void> {
  await wait(FIRST_MS);
  let last = boardStore.getState().stickies;
  let quiet = 0;
  for (let t = FIRST_MS; t < MAX_MS && quiet < QUIET_MS; t += 100) {
    await wait(100);
    const now = boardStore.getState().stickies;
    quiet = now === last ? quiet + 100 : 0;
    last = now;
  }
}

const HELP = `Cozytopia's in-page API (window.cozytopia). Every call returns a Promise; writes resolve to { ok: true, ... } or { ok: false, reason, detail?, errors? }.

Reads
- snapshot(): the student's Room and Board as a Snapshot (the JSON "Copy for your AI" gives). Today's to-dos are in it.
- summary(): the Board in words, with today's date.

Writes (the student sees each one and can undo it)
- open(snapshot): open a Snapshot (an object or JSON text), as a setup link would. To make a small change, read snapshot(), change it, and open it again; if its room is the one on screen, only the Board and settings change. A minimal one works too: { "v": 1, "room": { "scene": "<id>" } or { "prompt": "..." }, "system": "System([...])" }. Resolves to { ok: true, changed: [...] }.
- request(text): ask the room for a change in words, through the request slip ("make it rain and add a flute"). Resolves once the room is built, to { ok: true, room: "patch" | "new-room", summary }.

A write refuses with reason "busy" while the student is in the middle of something; try again shortly. Full guide: /agents`;

let page: PageHandlers | null = null;

const notReady = (): Refusal => ({ ok: false, reason: "not-ready", detail: "Cozytopia hasn't finished loading." });

/** Each sticky as one line of what changed. */
function changeLines(): string[] {
  const p = loadPending();
  if (!p) return [];
  const c = landingChange(p.board, boardStore.getState().stickies, p.putAway, p.how);
  return [...c.added.map((s) => `New: ${stickyHeadline(s)}`), ...c.changed.map((s) => `Changed: ${stickyHeadline(s)}`), ...fromBefore(c)];
}

/** A timer the AI's Snapshot carries over keeps running: a Snapshot stops timers, the student's focus block shouldn't. */
function keepRunningTimers(board: BoardSticky[]): BoardSticky[] {
  const now = new Map(boardStore.getState().stickies.map((s) => [s.id, s]));
  return board.map((s) => {
    const was = now.get(s.id);
    return s.kind === "timer" && was?.kind === "timer" && was.timer && s.timer?.minutes === was.timer.minutes ? { ...s, timer: was.timer } : s;
  });
}

async function open(input: unknown): Promise<{ ok: true; changed: string[] } | Refusal> {
  if (!page) return notReady();
  const busy = page.busy();
  if (busy) return { ok: false, reason: "busy", detail: busy };
  let raw = input;
  if (typeof input === "string") {
    try {
      raw = JSON.parse(input);
    } catch {
      return { ok: false, reason: "invalid", errors: ["not JSON"] };
    }
  }
  const r = readSnapshot(raw, { today: localDate(new Date()), now: Date.now(), sceneIds: page.sceneIds, defaultScene: page.sceneIds[0]! });
  if (!r.ok) return { ok: false, reason: "invalid", errors: [r.reason] };
  const o = r.opened;
  // Half a change is worse than none: a board or System that doesn't read stops the whole write.
  if (o.planDropped) return { ok: false, reason: "invalid", errors: ["the board or system couldn't be read"] };
  if (o.newer) return { ok: false, reason: "invalid", errors: ["written for a newer Cozytopia"] };
  // A link falls back to a default room quietly; an AI should hear that its room wasn't one.
  if (o.fellBack) return { ok: false, reason: "invalid", errors: ['room: give { "scene": "<a quick scene id from /agents>" }, { "prompt": "..." } or { "program": "..." }'] };
  page.open(o.board ? { ...o, board: keepRunningTimers(o.board) } : o);
  await settled();
  return { ok: true, changed: changeLines() };
}

/** A failed request that hit the weekly budget, not a fault. */
const isResting = (error: string | null | undefined) => /\b(402|429)\b|budget|credit|rate limit/i.test(error ?? "");

async function request(text: unknown): Promise<{ ok: true; room: "patch" | "new-room"; summary: string } | Refusal> {
  if (!page) return notReady();
  if (typeof text !== "string" || !text.trim()) return { ok: false, reason: "invalid", errors: ["a request needs some words"] };
  if (text.length > MAX_CHARS) return { ok: false, reason: "invalid", errors: [`a request is at most ${MAX_CHARS} characters`] };
  const busy = page.busy();
  if (busy) return { ok: false, reason: "busy", detail: busy };
  const r = await page.request(text.trim());
  if (r.outcome === "busy") return { ok: false, reason: "busy", detail: "a room is being built" };
  if (r.outcome === "failed") {
    return isResting(r.error)
      ? { ok: false, reason: "resting", detail: "The room's AI is resting for now; try again later." }
      : { ok: false, reason: "failed", detail: r.error ?? "the request didn't get through" };
  }
  return { ok: true, room: r.outcome, summary: boardContext() };
}

const api = Object.freeze({
  help: () => HELP,
  snapshot: async () => currentSnapshot(),
  summary: async () => boardContext(),
  open,
  request,
});

/** The page lends its handlers while mounted (null on unmount); the API object itself stays put. */
export function setPageHandlers(handlers: PageHandlers | null): void {
  page = handlers;
  if (typeof window !== "undefined") (window as unknown as { cozytopia?: typeof api }).cozytopia ??= api;
}

/** For tests: the API object without a window. */
export const inPageApi = api;
