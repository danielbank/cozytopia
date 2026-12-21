/**
 * Opening a setup link: the Board it brings, the bar that explains it, and
 * the Undo that puts the old Board back.
 *
 * A `board` replaces the Board outright; a `system` lands like a Planning
 * session (code writes the Why lines and the level's versions, old open
 * to-dos are rescued into the Brain dump, countdown events merge in, the
 * model's notes are put away). Either way the old Board is kept under one
 * storage key until the bar is dismissed, so Undo survives a reload. A Room
 * link only changes the Room: no Undo, no What changed?.
 */

import { createStore } from "zustand/vanilla";
import { useStore } from "zustand";
import { boardStore } from "../board/store";
import { dropExtraJams, ensureOneVibe, parseBoard, serializeBoard, type BoardSticky, type PlanLevel } from "../board/model";
import { browserStorage, type StorageLike } from "../board/persist";
import { putAwayStore, takeOff } from "../board/putAway";
import { asOneMove } from "../board/trash";
import { localDate } from "../board/countdown";
import { isRoughDay, roughDayStore, setRoughDay } from "../board/roughDay";
import { openTodos, putAwayOf } from "../planning/putAway";
import { buildSystem, type Planned } from "../planning/system";
import { landSystem, stopLanding } from "../planning/land";
import type { Part } from "../planning/turn";

const LANDING_KEY = "cozytopia.landing.v1";
/** What Recently deleted calls the stickies a link's setup took off the wall. */
const REPLACED = "Replaced by your AI's setup";

/** What the landing bar says and offers. */
export interface LandingBar {
  /** `plan`: a setup link changed the Board (Undo, What changed?). `room`: a Room link (the Board is untouched). */
  kind: "plan" | "room";
  /** A plan: `board` replaced the Board outright; `system` landed like a Planning session. */
  how?: "board" | "system";
  /** How many stickies were on the wall before (What changed? says where they went). */
  before: number;
  /** The link's own room couldn't be opened: the place it fell back to. */
  fellBackTo?: string;
  /** Written by a newer Cozytopia: only its room opened. */
  newer?: boolean;
  /** A plan came but couldn't be read: the Board was left alone. */
  planDropped?: boolean;
  /** Came back after a reload: the room is whatever the student opened, so only Undo is offered. */
  restored?: boolean;
  /** Written by the student's AI through the in-page API (`window.cozytopia`), not a link. */
  byApi?: boolean;
}

interface LandingState {
  bar: LandingBar | null;
  /** The room opened without sound: the bar offers ▶ Start the music (the gesture browsers need). */
  silent: boolean;
}

export const landingStore = createStore<LandingState>(() => ({ bar: null, silent: false }));

export function useLanding<T>(selector: (s: LandingState) => T): T {
  return useStore(landingStore, selector);
}

/** What Undo needs, kept in storage until the bar is dismissed. */
interface Pending {
  v: 1;
  /** The Board before the link, as stored. */
  board: string;
  /** Notes the link's System put away (Undo takes them off the pile again). */
  putAway: string[];
  /** Rough day? was switched on by the link. */
  rough: boolean;
  before: number;
  how: "board" | "system";
}

function savePending(p: Pending, storage: StorageLike | null = browserStorage()): void {
  try {
    storage?.setItem(LANDING_KEY, JSON.stringify(p));
  } catch {}
}

export function loadPending(storage: StorageLike | null = browserStorage()): (Omit<Pending, "board"> & { board: BoardSticky[] }) | null {
  try {
    const raw = JSON.parse(storage?.getItem(LANDING_KEY) ?? "null") as Partial<Pending> | null;
    if (!raw || raw.v !== 1 || typeof raw.board !== "string") return null;
    const board = parseBoard(raw.board);
    if (!board) return null;
    return {
      v: 1,
      board,
      putAway: Array.isArray(raw.putAway) ? raw.putAway.filter((x): x is string => typeof x === "string") : [],
      rough: raw.rough === true,
      before: typeof raw.before === "number" ? raw.before : 0,
      how: raw.how === "board" ? "board" : "system",
    };
  } catch {
    return null;
  }
}

function clearPending(storage: StorageLike | null = browserStorage()): void {
  try {
    storage?.removeItem?.(LANDING_KEY);
  } catch {}
}

const studyCount = (list: readonly BoardSticky[]) => list.filter((s) => s.kind !== "vibe").length;

/** Keep the Board as it is now, for Undo. An earlier link's Undo, not yet dismissed, keeps its own (older) Board. */
function keepForUndo(putAway: string[], rough: boolean, how: Pending["how"]): number {
  const earlier = loadPending();
  const now = boardStore.getState().stickies;
  const before = earlier ? earlier.before : studyCount(now);
  savePending({
    v: 1,
    board: earlier ? serializeBoard(earlier.board) : serializeBoard(now),
    putAway: [...(earlier?.putAway ?? []), ...putAway],
    rough: (earlier?.rough ?? false) || rough,
    before,
    how: earlier?.how ?? how,
  });
  return before;
}

/** How many stickies the bar says were there before: an earlier link's, while its Undo stands. */
export function beforeCount(): number {
  return loadPending()?.before ?? studyCount(boardStore.getState().stickies);
}

/** Whether Rough day? is on today already. */
const roughNow = (today: string) => isRoughDay(roughDayStore.getState().day, today);

/** A `board`: it replaces the Board outright. Returns how many stickies were there before. */
export function landBoard(list: readonly BoardSticky[], rough: boolean): number {
  const today = localDate(new Date());
  const turnOn = rough && !roughNow(today);
  const before = keepForUndo([], turnOn, "board");
  cancelLater();
  stopLanding();
  asOneMove(REPLACED, () => boardStore.setState({ stickies: ensureOneVibe(dropExtraJams([...list])), editing: null, notice: null }));
  if (turnOn) setRoughDay(true);
  return before;
}

/** A `system`'s stickies, built as a Planning session builds them, against the Board on the wall now. */
export function planFor(plan: readonly Part[], level: PlanLevel, rough: boolean): Planned[] {
  const today = localDate(new Date());
  const old = boardStore.getState().stickies;
  return buildSystem({
    plan,
    level,
    today,
    lowDay: rough || roughNow(today),
    old,
    putAway: putAwayOf(old).length + putAwayStore.getState().notes.length,
  });
}

/** A System waiting to land (`landPlan`'s delay): Undo, another link or a Board cancels it. */
let later: ReturnType<typeof setTimeout> | null = null;

function cancelLater(): void {
  if (later) clearTimeout(later);
  later = null;
}

/**
 * A `system`: the old Board is kept for Undo at once (so Undo works from the
 * moment the bar shows), then, after `delayMs` (once the room's chrome is on
 * screen, so it lands clear of it), the System lands as a Planning session's
 * does: the model's notes put away, the rest folded in. Undo or another link
 * before then cancels it. Returns how many stickies were there before.
 */
export function landPlan(planned: readonly Planned[], rough: boolean, delayMs = 0): number {
  const today = localDate(new Date());
  const turnOn = rough && !roughNow(today);
  const away = putAwayOf(boardStore.getState().stickies).map((s) => s.id);
  const before = keepForUndo(away, turnOn, "system");
  if (turnOn) setRoughDay(true);
  cancelLater();
  const land = () => {
    later = null;
    landSystem(planned, boardStore, { notice: false, replaced: REPLACED });
  };
  if (delayMs > 0) later = setTimeout(land, delayMs);
  else land();
  return before;
}

/** What a link changed on the wall, worked out from the Board kept for Undo. */
export interface LandingChange {
  /** On the wall now and not before, in wall order. */
  added: BoardSticky[];
  /** On the wall before and now, with different content (moving or resizing one doesn't count). */
  changed: BoardSticky[];
  /** Old stickies now on the put-away pile. */
  putAway: number;
  /** Old stickies now in Recently deleted. */
  deleted: number;
  /** Old notes had open to-dos, now in the new Brain dump. */
  todosRescued: boolean;
}

/** What a sticky says, apart from where it sits and how big it is (a running timer's clock isn't content either). */
const content = (s: BoardSticky) =>
  JSON.stringify([s.kind, s.text, s.color, s.countdown ?? null, s.plan ?? null, s.timer?.minutes ?? null]);

/** Pure: the difference between the Board before a link and the wall now. */
export function landingChange(
  before: readonly BoardSticky[],
  now: readonly BoardSticky[],
  putAwayIds: readonly string[],
  how: "board" | "system",
): LandingChange {
  const was = new Set(before.map((s) => s.id));
  const on = new Set(now.map((s) => s.id));
  const away = new Set(putAwayIds);
  const left = before.filter((s) => s.kind !== "vibe" && !on.has(s.id));
  const old = new Map(before.map((s) => [s.id, s]));
  return {
    added: now.filter((s) => s.kind !== "vibe" && !was.has(s.id)),
    changed: now.filter((s) => s.kind !== "vibe" && old.has(s.id) && content(old.get(s.id)!) !== content(s)),
    putAway: left.filter((s) => away.has(s.id)).length,
    deleted: left.filter((s) => !away.has(s.id)).length,
    todosRescued: how === "system" && left.some((s) => s.kind === "study" && openTodos(s.text).length > 0),
  };
}

/** Where the old stickies went, in the student's words. */
export function fromBefore(c: { putAway: number; deleted: number; todosRescued: boolean }): string[] {
  const n = (k: number) => (k === 1 ? "1 sticky" : `${k} stickies`);
  const out: string[] = [];
  if (c.todosRescued) out.push("Your open to-dos are in the new Loose ends.");
  if (c.putAway) out.push(`${n(c.putAway)} put away: bring ${c.putAway === 1 ? "it" : "them"} back from Once a week.`);
  if (c.deleted) out.push(`${n(c.deleted)} in Recently deleted.`);
  return out;
}

export function showBar(bar: LandingBar): void {
  landingStore.setState({ bar });
}

/** Undo: the Board from before the link, and the pile and Rough day as they were. */
export function undoLanding(): void {
  const p = loadPending();
  cancelLater();
  stopLanding();
  if (p) {
    takeOff(p.putAway);
    asOneMove("Your AI's setup, undone", () => boardStore.setState({ stickies: p.board, editing: null }));
    if (p.rough) setRoughDay(false);
    boardStore.getState().notify("Your stickies from before are back.");
  }
  clearPending();
  landingStore.setState({ bar: null });
}

/** The bar for a setup link whose Undo still stands, or null when there's none. */
function standingBar(): LandingBar | null {
  const p = loadPending();
  return p ? { kind: "plan", how: p.how, before: p.before, restored: true } : null;
}

/**
 * The bar is dismissed (or Got it ♪): the link's Board stays, and Undo is gone.
 * A Room link's bar never touched the Board, so dismissing it leaves an
 * earlier setup link's Undo standing, and that bar comes back.
 */
export function dismissLanding(): void {
  if (landingStore.getState().bar?.kind === "room") {
    landingStore.setState({ bar: standingBar() });
    return;
  }
  clearPending();
  landingStore.setState({ bar: null });
}

/** After a reload: a link's Undo not yet dismissed brings its bar back. */
export function restoreLanding(): void {
  const bar = standingBar();
  if (bar) showBar(bar);
}
