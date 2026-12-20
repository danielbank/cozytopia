/**
 * PROTOTYPE (mcp-app branch): the open room as the host's AI reads it.
 *
 * - `liveState()`: the room as it shows now (lamps, settings, the Board with
 *   its geometry) and a fresh Snapshot and link, including what the user
 *   changed in the widget.
 * - The widget publishes it as model context after every change, so the AI
 *   can read the live room even where the host doesn't offer app tools.
 * - Supersession: when the AI opens the room again, the newest copy wins and
 *   older copies stand down (greyed, silent, no context, no tools).
 */

import type { App } from "@modelcontextprotocol/ext-apps";
import { currentSettings, vibeStore } from "@cozytopia/room/vibe";
import { useRoomStore } from "@cozytopia/room/store";
import { boardStore } from "@cozytopia/room/board/store";
import { localDate } from "@cozytopia/room/board/countdown";
import { roughDayStore } from "@cozytopia/room/board/roughDay";
import { getEngine } from "@cozytopia/room/audio";
import { linkFor, writeSnapshot, type Snapshot } from "@cozytopia/room/share/snapshot";
import { roomState, type Marks } from "../roomControl";
import { arrange, boardView, offBoard, overlaps, studyStickies, type BoardBox } from "../boardControl";
import { onStillRect } from "@cozytopia/room/stillRect";
import type { BoardSticky, Rect } from "@cozytopia/room/board/model";
import { placementAvoid } from "@cozytopia/room/board/delivery";

// --- The room this frame opened ---------------------------------------------------

let source: { scene: string | null; program: string; title: string } | null = null;

export function setRoomSource(s: { scene: string | null; program: string; title: string }): void {
  source = s;
}

export const roomOpen = () => source !== null;

export function marks(): Marks {
  const scene = useRoomStore.getState().scene;
  return {
    lamps: Object.fromEntries(Object.entries(scene?.marks ?? {}).map(([id, m]) => [id, { bulb: m.bulb }])),
    cups: Object.keys(scene?.props ?? {}),
  };
}

/** The Board's box on screen (laid over the Still) and how big stickies are drawn in it. */
export function boardBox(): BoardBox {
  const el = document.querySelector<HTMLElement>("[data-board-box]");
  const w = el?.clientWidth || window.innerWidth,
    h = el?.clientHeight || window.innerHeight;
  // The drawn scale, read off a sticky on screen: stored sizes are full-size px.
  let scale = 1;
  for (const s of boardStore.getState().stickies) {
    const node = document.querySelector<HTMLElement>(`[data-sticky-id="${CSS.escape(s.id)}"]`);
    if (node && s.w > 0 && node.offsetWidth > 0) {
      scale = Math.round((node.offsetWidth / s.w) * 100) / 100;
      break;
    }
  }
  return { w: Math.round(w), h: Math.round(h), scale };
}

/** The room as it shows now: settings, and each lamp as the canvas draws it. */
export function shownRoom() {
  const state = roomState(currentSettings(), marks());
  const drawn = useRoomStore.getState().lamps;
  const e = getEngine()?.getState();
  return {
    title: source?.title ?? "Your room",
    ...state,
    // What the picture draws, not only what was asked: a lamp is lit only if the canvas lights it.
    lamps: state.lamps.map((l) => ({
      ...l,
      on: (drawn[l.id]?.level ?? 0) > 0.01,
      level: Math.round((drawn[l.id]?.level ?? 0) * 100) / 100,
    })),
    music: {
      ...state.music,
      playing: !!e?.playing && !e.paused,
      paused: !!e?.playing && !!e.paused,
      ...(e?.playing ? {} : { note: "The band hasn't started: the user taps the room to start it." }),
    },
  };
}

function liveSnapshot(): Snapshot {
  const now = new Date();
  return writeSnapshot({
    scene: source?.scene ?? null,
    program: source?.program ?? "",
    hand: vibeStore.getState().hand,
    stickies: savedStickies(),
    roughDay: roughDayStore.getState().day,
    today: localDate(now),
    now: now.getTime(),
  });
}

/** The Board as the AI sees it: each study sticky's place, plus what overlaps or falls off as drawn here. */
export function shownBoard() {
  const list = boardStore.getState().stickies;
  const box = boardBox();
  return {
    fittedToFrame: fitted !== null && list === fitted,
    units:
      "x, y: % of the board from its top-left corner. w, h: px at full size (drawn at w × scale here). z: stacking order, 1 at the back.",
    size: box,
    stickies: boardView(list),
    overlapping: overlaps(list, box),
    offBoard: offBoard(list, box),
  };
}

const siteBase = () => new URL(".", document.baseURI).href;

export async function liveState() {
  const snapshot = liveSnapshot();
  return { room: shownRoom(), board: shownBoard(), snapshot, link: await linkFor(siteBase(), snapshot) };
}

// --- Fitting the Board to the frame -----------------------------------------------

/** The Board as it landed, and the layout drawn in its place to fit this frame (null while it fits as saved). */
let landed: BoardSticky[] | null = null;
let fitted: BoardSticky[] | null = null;
let fittedFor = "";

/** The layout a Snapshot keeps: as saved, until the Board is changed here. */
function savedStickies(): BoardSticky[] {
  const now = boardStore.getState().stickies;
  return fitted !== null && now === fitted && landed ? [...landed] : now;
}

const fits = (list: readonly BoardSticky[], box: BoardBox) => !overlaps(list, box).length && !offBoard(list, box).length;

/** A rect in % of the Board's box, as % of the frame (the page's own measures are in frame %). */
function toFrame(): ((r: Rect) => Rect) | null {
  const el = document.querySelector<HTMLElement>("[data-board-box]");
  if (!el) return null;
  const b = el.getBoundingClientRect();
  const vw = window.innerWidth,
    vh = window.innerHeight;
  return (r) => ({
    x: ((b.left + (r.x / 100) * b.width) / vw) * 100,
    y: ((b.top + (r.y / 100) * b.height) / vh) * 100,
    w: (((r.w / 100) * b.width) / vw) * 100,
    h: (((r.h / 100) * b.height) / vh) * 100,
  });
}

/** What the site's Tidy steps around: the window glass, the room's lamp and cup, and chrome (here, the size toggle). */
function roomAvoid(): ((r: Rect) => number) | undefined {
  const at = toFrame();
  if (!at) return undefined;
  const cost = placementAvoid({ w: window.innerWidth, h: window.innerHeight });
  return (r) => cost(at(r));
}

/** Only the frame's own controls (marked data-keep-clear). */
function chromeAvoid(): ((r: Rect) => number) | undefined {
  const at = toFrame();
  if (!at) return undefined;
  const vw = window.innerWidth,
    vh = window.innerHeight;
  const chrome = [...document.querySelectorAll<HTMLElement>("[data-keep-clear]")].map((el) => {
    const c = el.getBoundingClientRect();
    return { x: (c.left / vw) * 100, y: (c.top / vh) * 100, w: (c.width / vw) * 100, h: (c.height / vh) * 100 };
  });
  return (r) => {
    const f = at(r);
    return chrome.some((c) => f.x < c.x + c.w && c.x < f.x + f.w && f.y < c.y + c.h && c.y < f.y + f.h) ? 1 : 0;
  };
}

/**
 * Tidy rows at this frame's real size. Three tries (around the window, lamp
 * and controls; around the controls only; plain rows), and the one that fits
 * (no overlap, nothing off) and covers the least of the room wins: in a small
 * frame, plain rows along the top often cover less than stepping around does.
 */
export function arrangeHere(list: readonly BoardSticky[], order: readonly string[] = []): { stickies: BoardSticky[]; unknown: string[] } {
  const box = boardBox();
  const room = roomAvoid();
  const tries = [room, chromeAvoid(), undefined].map((avoid) => arrange(list, box, order, avoid));
  if (!room) return tries[tries.length - 1]!;
  const cost = (l: readonly BoardSticky[]) =>
    studyStickies(l).reduce(
      (sum, s) => sum + room({ x: s.x, y: s.y, w: ((s.w * box.scale) / box.w) * 100, h: ((s.h * box.scale) / box.h) * 100 }),
      0,
    );
  const fitting = tries.filter((t) => fits(t.stickies, box));
  if (!fitting.length) return tries[tries.length - 1]!;
  return fitting.reduce((best, t) => (cost(t.stickies) < cost(best.stickies) ? t : best));
}

let refit: (() => void) | null = null;

/** The Board's box changed size with nothing else changing (the Radio appeared or went): fit again. */
export const boardBoxChanged = () => refit?.();

/**
 * Once the stickies stop arriving (a System lands one by one) and the Board is
 * laid over the Still: tidy for real when the AI asked; otherwise, while
 * nobody has changed the Board, draw a tidy layout in place of a saved one
 * that overlaps or falls off this frame, without saving it, and check again
 * whenever the frame changes (inline ↔ side pane).
 */
export function fitBoardToFrame(asked: boolean): void {
  refit = () => soon();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const check = () => {
    timer = null;
    if (!document.querySelector("[data-board-box]")) return;
    const now = boardStore.getState().stickies;
    const box = boardBox();
    if (asked) {
      asked = false;
      boardStore.setState({ stickies: arrangeHere(now).stickies });
      return;
    }
    landed ??= now;
    // Changed here (a tick, a move, the AI's tools): that layout is the Board now.
    if (now !== landed && now !== fitted) return;
    const key = `${box.w}x${box.h}@${box.scale}`;
    if (now === fitted && key === fittedFor) return;
    fittedFor = key;
    fitted = fits(landed, box) ? null : arrangeHere(landed).stickies;
    const show = fitted ?? landed;
    if (show !== now) boardStore.setState({ stickies: show });
  };
  const soon = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(check, 600);
  };
  boardStore.subscribe((b, prev) => b.stickies !== prev.stickies && soon());
  onStillRect(soon);
  window.addEventListener("resize", soon);
  soon();
}

// --- Supersession -------------------------------------------------------------------

/** The key `open_room` stamped on this copy: later calls win. */
interface Key {
  openedAt: number;
  seq: number;
  frame: string;
}

const FRAME = Math.random().toString(36).slice(2);
let mine: Key | null = null;
let superseded = false;
const onSuperseded = new Set<() => void>();
const rooms = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("cozytopia-rooms");

const newer = (a: Key, b: Key) =>
  a.openedAt !== b.openedAt ? a.openedAt > b.openedAt : a.seq !== b.seq ? a.seq > b.seq : a.frame > b.frame;

export const isSuperseded = () => superseded;

export function whenSuperseded(fn: () => void): () => void {
  onSuperseded.add(fn);
  return () => onSuperseded.delete(fn);
}

function hear(other: Key) {
  if (!mine || superseded || other.frame === mine.frame || !newer(other, mine)) return;
  superseded = true;
  for (const fn of onSuperseded) fn();
}

/** Join the election once this copy's key is known (from its tool result). */
export function claimRoom(openedAt: number | undefined, seq: number | undefined): void {
  if (!Number.isFinite(openedAt)) return;
  mine = { openedAt: openedAt!, seq: Number.isFinite(seq) ? seq! : 0, frame: FRAME };
  rooms?.addEventListener("message", (m: MessageEvent<{ type: string; key: Key }>) => {
    if (!m.data?.key) return;
    hear(m.data.key);
    // An older copy says hello: tell it we're here, so it stands down.
    if (m.data.type === "hello" && mine && newer(mine, m.data.key)) rooms.postMessage({ type: "here", key: mine });
  });
  rooms?.postMessage({ type: "hello", key: mine });
}

// --- Model context --------------------------------------------------------------------

function contextText(s: Awaited<ReturnType<typeof liveState>>): string {
  const lamps = s.room.lamps.map((l) => `"${l.id}" ${l.on ? `on ${l.level} (${l.bulb})` : "off"}`).join(", ") || "none";
  const cups = s.room.cups.map((c) => `"${c.id}" ${c.steaming ? "steaming" : "still"}`).join(", ") || "none";
  const b = s.board;
  const stickies = b.stickies
    .map((t) => `- "${t.id}" ${t.label}: "${t.headline}" x ${t.x} y ${t.y} w ${t.w} h ${t.h} rotation ${t.rotation} z ${t.z}`)
    .join("\n");
  return [
    `The Cozytopia room "${s.room.title}" is open in this chat, as the user sees it now (their ticks, moves and settings included).`,
    `Lamps: ${lamps}. Cups: ${cups}. Hour ${s.room.hour}, rain ${s.room.rain}, snow ${s.room.snow}, cloud ${s.room.cloud}. Band: ${s.room.music.playing ? "playing" : s.room.music.paused ? 'paused (update_room "paused": false plays it again)' : "not started"}, ${s.room.music.standard} at ${s.room.music.bpm} bpm.`,
    `Board, drawn ${b.size.w}×${b.size.h} px at scale ${b.size.scale}. ${b.units}`,
    ...(b.fittedToFrame
      ? ["The stickies are laid out to fit this frame for now; the Snapshot keeps the saved layout until the Board is changed."]
      : []),
    stickies || "(no stickies)",
    b.overlapping.length
      ? `Overlapping as drawn: ${b.overlapping.map(([x, y]) => `"${x}"+"${y}"`).join(", ")}.`
      : "Nothing overlaps as drawn.",
    `To change this room without its widget's tools, call open_room with this Snapshot, changed (add "tidy": true to lay the stickies out). The new copy replaces this one:`,
    JSON.stringify(s.snapshot),
    `Link to give the user for this room as it is now: ${s.link}`,
  ].join("\n");
}

let timer: ReturnType<typeof setTimeout> | null = null;

/** Publish the live room as model context now, and after every change (settled for a moment). */
export function startPublishing(app: App): void {
  const publish = async () => {
    timer = null;
    if (superseded || !source) return;
    try {
      const s = await liveState();
      await app.updateModelContext({ content: [{ type: "text", text: contextText(s) }] });
    } catch (e) {
      console.warn("[cozy-mcp] model context not updated", e);
    }
  };
  const soon = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(publish, 1200);
  };
  boardStore.subscribe((b, prev) => b.stickies !== prev.stickies && soon());
  vibeStore.subscribe((v, prev) => (v.hand !== prev.hand || v.program !== prev.program) && soon());
  // The band starting, pausing or playing again (the engine exists only once the user taps).
  const watchEngine = () => {
    const e = getEngine();
    if (!e) return false;
    const said = () => `${e.getState().playing}/${e.getState().paused}`;
    let was = said();
    e.subscribe(() => {
      if (said() === was) return;
      was = said();
      soon();
    });
    soon();
    return true;
  };
  if (!watchEngine()) {
    const poll = setInterval(() => watchEngine() && clearInterval(poll), 1000);
  }
  // The board's size and scale change with the frame (inline ↔ side pane), and with them what overlaps.
  window.addEventListener("resize", soon);
  soon();
}
