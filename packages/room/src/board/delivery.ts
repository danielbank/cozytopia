/**
 * Delivery: how stickies written in a streamed program land on the Board.
 *
 * A `Sticky`, `Timer` or `Remove` statement is a *delivery*. While it streams, its
 * component shows a preview at a spot the Board reserves; once the statement
 * is complete it is copied into the Board store, which owns it from then on
 * (drags, edits, ticks and deletes never touch the program). The model never
 * places stickies.
 *
 * Each program run is a *generation*. The ledger records which statements of
 * which generation were delivered, so a re-render, a Patch merge or
 * re-opening a saved room never delivers the same sticky twice.
 *
 * Generations from Recorded streams deliver *temporary* stickies: not saved,
 * swept when the room changes, made permanent by any user edit.
 *
 * A quick scene's stickies get fixed ids (`scene:<scene>:<statement>`), so
 * they belong to that scene: playing a quick scene puts away every other
 * scene's stickies (with an Undo if you'd touched them), and coming back to
 * one never lands a second copy of a sticky that's still on the board.
 */

import { useEffect } from "react";
import { createStore, type StoreApi } from "zustand/vanilla";
import { useStore } from "zustand";
import { PAPER_COLORS, tiltFor, type PaperColor } from "../paper";
import { DEFAULT_H, DEFAULT_W, MAX_STICKIES, freeSpot, newId, overlapArea, sceneOf, truncate, type Rect } from "./model";
import { cleanEvents, hasDatedEvent, localDate, makeCountdown, type CountdownEvent } from "./countdown";
import { makeTimer } from "./timer";
import { boardStore, type BoardState } from "./store";
import { getGlass, glassOverlap } from "../glass";
import { roomSpots, stillRect, type RoomSpot } from "../stillRect";

export interface Generation {
  id: string;
  /** Recorded stream: its stickies are temporary. */
  temporary: boolean;
  /** A quick scene's id: its stickies get that scene's fixed ids. */
  scene?: string;
}

/** The fixed id of a quick scene's sticky (or timer). */
const sceneStickyId = (scene: string, statement: string) => `scene:${scene}:${statement}`;

/**
 * The Room a generation shows, as stickies are stamped with it: a quick scene
 * by its id (so it's the same Room on every visit), any other room by its
 * generation (kept through a Patch, Continue and Undo).
 */
const roomKeyOf = (g: Pick<Generation, "id" | "scene">) => (g.scene ? `scene:${g.scene}` : g.id);

/** A spot held for a sticky that's still streaming; the delivered sticky takes it. */
export interface Reservation {
  id: string;
  x: number;
  y: number;
  rotation: number;
}

export interface StickyDelivery {
  text: string;
  color?: string;
  /** Id of an existing sticky whose text and colour this replaces. */
  replaces?: string;
}

export interface DeliveryState {
  generation: Generation | null;
  /** Statement names that have finished streaming in the current generation. */
  complete: ReadonlySet<string>;
  /** Ledger keys (`generation:statement`) already delivered. */
  delivered: ReadonlySet<string>;
  /**
   * What each delivered statement said (its props' fingerprint), so a Patch
   * that rewrites a statement re-delivers it while an unchanged one doesn't.
   * Older saved rooms have none: those count as delivered whatever they say.
   */
  signatures: Readonly<Record<string, string>>;
  /** The sticky each delivered statement landed as, so a rewrite updates it in place. */
  landed: Readonly<Record<string, string>>;
  /** Patches applied to this generation so far; a rewrite only counts across a Patch. */
  patch: number;
  /** The Patch count when each statement was delivered. */
  deliveredAt: Readonly<Record<string, number>>;
  /** Reserved spots by ledger key. */
  reservations: Readonly<Record<string, Reservation>>;
}

/** What a room saves of its delivery ledger. */
export interface SavedLedger {
  delivered: string[];
  signatures: Record<string, string>;
  landed: Record<string, string>;
}

export const ledgerKey = (generation: string, statement: string) => `${generation}:${statement}`;

/** A delivery's fingerprint: what its statement said. */
const signature = (props: object) => JSON.stringify(props);

/**
 * Whether a statement saying `props` has already been delivered in the
 * current generation (so its component shouldn't deliver it again).
 */
export function isDelivered(s: DeliveryState, statement: string, props: object): boolean {
  if (!s.generation) return true;
  return standingOf(s, ledgerKey(s.generation.id, statement), props) === "same";
}

/**
 * Where a statement stands: "new" (not delivered yet), "same" (delivered and
 * unchanged), "rewritten" (a later Patch changed it: update it in place) or
 * "late" (changed within the same stream: the renderer handed a finished
 * statement its props a render late, so what landed was behind).
 */
function standingOf(s: DeliveryState, k: string, props: object): "new" | "same" | "rewritten" | "late" {
  if (!s.delivered.has(k)) return "new";
  const was = s.signatures[k];
  if (was === undefined || was === signature(props)) return "same";
  return (s.deliveredAt[k] ?? 0) < s.patch ? "rewritten" : "late";
}

export function newGenerationId(): string {
  return `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Statements that have finished streaming: every `name = …` line that another
 * line follows, or all of them once the stream is done. Strings escape their
 * newlines, so one statement is one line.
 */
export function completeStatements(text: string, streaming: boolean): Set<string> {
  const lines = text.split("\n");
  const upto = streaming ? lines.length - 1 : lines.length;
  const out = new Set<string>();
  for (let i = 0; i < upto; i++) {
    const m = /^\s*([A-Za-z_][\w]*)\s*=/.exec(lines[i]!);
    if (m) out.add(m[1]!);
  }
  return out;
}

const color = (c: string | undefined): PaperColor => (PAPER_COLORS.includes(c as PaperColor) ? (c as PaperColor) : "butter");

export interface Viewport {
  w: number;
  h: number;
}

const browserViewport = (): Viewport =>
  typeof window === "undefined" ? { w: 1440, h: 900 } : { w: window.innerWidth, h: window.innerHeight };

/** Page chrome to keep clear, in % of the viewport. A `hard` one is never covered if any other spot exists. */
export type KeepClear = Rect & { hard?: boolean };

/**
 * Any overlap with hard chrome outweighs every other cost: a whole Board of
 * stacked stickies is at most a few 10⁴ in %², so this is an exclusion in all but name.
 */
const HARD = 1e6;

/** Covering the room's cup or lamp costs more than soft chrome: they're what the frame keeps in view. */
const SPOT = 6;

/**
 * What a spot costs beyond other stickies: covering the window glass (when the
 * Room has published where it is), covering its cup or lamp, hiding under page chrome, and
 * never (when anything else is free) hiding hard chrome like the Share tab.
 */
export const placementPenalty = (vp: Viewport, chrome: KeepClear[], spots: readonly RoomSpot[] = roomSpots()) => {
  const marks = spots.map((p) => ({
    x: ((p.x - p.w / 2) / vp.w) * 100,
    y: ((p.y - p.h / 2) / vp.h) * 100,
    w: (p.w / vp.w) * 100,
    h: (p.h / vp.h) * 100,
  }));
  return (r: Rect) => {
    const g = getGlass();
    return (
      (g ? glassOverlap(g, r, vp.w, vp.h, stillRect()) : 0) +
      marks.reduce((sum, m) => sum + SPOT * overlapArea(r, m), 0) +
      chrome.reduce((sum, c) => sum + (c.hard ? HARD : 4) * overlapArea(r, c), 0)
    );
  };
};

/**
 * Page chrome (top bar, code panel…) marked `data-keep-clear`, in % of the
 * viewport. `data-keep-clear="hard"` marks chrome no sticky may land on.
 */
function domKeepClear(vp: Viewport): KeepClear[] {
  if (typeof document === "undefined") return [];
  return [...document.querySelectorAll<HTMLElement>("[data-keep-clear]")].map((el) => {
    const r = el.getBoundingClientRect();
    const rect = { x: (r.left / vp.w) * 100, y: (r.top / vp.h) * 100, w: (r.width / vp.w) * 100, h: (r.height / vp.h) * 100 };
    return el.dataset.keepClear === "hard" ? { ...rect, hard: true } : rect;
  });
}

/** What new stickies should avoid on this page right now: the window glass and the chrome. */
export function placementAvoid(vp: Viewport = browserViewport()): (r: Rect) => number {
  return placementPenalty(vp, domKeepClear(vp));
}

export function createDelivery(
  board: StoreApi<BoardState>,
  viewport: () => Viewport = browserViewport,
  keepClear: (vp: Viewport) => KeepClear[] = domKeepClear,
) {
  const store = createStore<DeliveryState>(() => ({
    generation: null,
    complete: new Set(),
    delivered: new Set(),
    signatures: {},
    landed: {},
    patch: 0,
    deliveredAt: {},
    reservations: {},
  }));

  const key = (statement: string) => {
    const g = store.getState().generation;
    return g ? ledgerKey(g.id, statement) : null;
  };

  const markDelivered = (k: string, props: object, landedAs?: string | null) => {
    const { delivered, reservations, signatures, landed, deliveredAt, patch } = store.getState();
    const rest = { ...reservations };
    delete rest[k];
    store.setState({
      delivered: new Set(delivered).add(k),
      reservations: rest,
      signatures: { ...signatures, [k]: signature(props) },
      landed: landedAs ? { ...landed, [k]: landedAs } : landed,
      deliveredAt: { ...deliveredAt, [k]: patch },
    });
  };

  const standing = (k: string, props: object) => standingOf(store.getState(), k, props);
  /** In a quick scene, the id of this statement's sticky if it's already on the board. */
  const onBoard = (statement: string): string | null => {
    const scene = store.getState().generation?.scene;
    if (!scene) return null;
    const id = sceneStickyId(scene, statement);
    return board.getState().stickies.some((s) => s.id === id) ? id : null;
  };
  /** The text each statement's sticky landed with, to tell a late catch-up from the user's own edit. */
  const landedText: Record<string, string> = {};

  return {
    store,

    /**
     * A new program run. The room changed, so temporary stickies are swept.
     * `alreadyDelivered` restores a saved room's ledger.
     */
    startGeneration(
      g: Generation,
      alreadyDelivered: readonly string[] = [],
      ledger: Partial<Pick<SavedLedger, "signatures" | "landed">> = {},
    ) {
      board.getState().sweepTemporary();
      if (g.scene) {
        // Another scene's stickies you'd kept go too, with one Undo.
        const others = board.getState().stickies.filter((s) => {
          const from = sceneOf(s.id);
          return from !== null && from !== g.scene;
        });
        if (others.length)
          board.getState().removeMany(
            others.map((s) => s.id),
            (n) => (n === 1 ? "Put away 1 sticky from the last scene." : `Put away ${n} stickies from the last scene.`),
          );
      }
      const st = store.getState();
      const delivered = new Set(st.delivered);
      for (const k of alreadyDelivered) delivered.add(k);
      store.setState({
        generation: g,
        complete: new Set(),
        delivered,
        // A saved room's fingerprints and landed stickies, so its statements can still be rewritten.
        signatures: { ...st.signatures, ...(ledger.signatures ?? {}) },
        landed: { ...st.landed, ...(ledger.landed ?? {}) },
        reservations: {},
      });
      // New stickies belong to this Room now, and a Room link's stickies land in it.
      board.getState().setRoom(roomKeyOf(g));
    },

    /**
     * A Patch to the room on screen: the same generation continues, so its
     * delivered statements aren't delivered again, and nothing is swept. What
     * the Patch delivers is the user's own (live), even over a recorded scene.
     */
    continueGeneration() {
      const g = store.getState().generation;
      if (!g) return;
      // Patching a recorded scene makes it your room: its stickies are yours to keep.
      if (g.temporary) {
        board.setState((b) => ({
          stickies: b.stickies.map((s) => {
            if (!s.temporary) return s;
            const kept = { ...s };
            delete kept.temporary;
            return kept;
          }),
        }));
      }
      store.setState({ generation: { ...g, temporary: false }, patch: store.getState().patch + 1 });
    },

    /** Stop delivering (the Room was left). Reservations are dropped. */
    endGeneration() {
      store.setState({ generation: null, complete: new Set(), reservations: {} });
      board.getState().setRoom(null);
    },

    setComplete(names: Set<string>) {
      const cur = store.getState().complete;
      if (names.size === cur.size && [...names].every((n) => cur.has(n))) return;
      store.setState({ complete: names });
    },

    /** The current generation's ledger, to save with the room (and restore on resume). */
    ledgerInGeneration(): SavedLedger {
      const st = store.getState();
      const g = st.generation;
      if (!g) return { delivered: [], signatures: {}, landed: {} };
      const mine = (k: string) => k.startsWith(`${g.id}:`);
      const pick = (r: Readonly<Record<string, string>>) => Object.fromEntries(Object.entries(r).filter(([k]) => mine(k)));
      return { delivered: [...st.delivered].filter(mine), signatures: pick(st.signatures), landed: pick(st.landed) };
    },

    /** Ledger keys delivered in the current generation (saved with the room). */
    deliveredInGeneration(): string[] {
      const g = store.getState().generation;
      if (!g) return [];
      return [...store.getState().delivered].filter((k) => k.startsWith(`${g.id}:`));
    },

    /** Hold a free spot for a streaming sticky. Idempotent per statement. */
    reserve(statement: string): Reservation | null {
      const k = key(statement);
      if (!k) return null;
      const st = store.getState();
      if (st.delivered.has(k)) return null;
      if (onBoard(statement)) return null; // a scene's sticky that's still here: nothing will land
      const existing = st.reservations[k];
      if (existing) return existing;
      const vp = viewport();
      const others = Object.values(st.reservations).map((r) => ({
        x: r.x,
        y: r.y,
        w: (DEFAULT_W / vp.w) * 100,
        h: (DEFAULT_H / vp.h) * 100,
      }));
      const spot = freeSpot(board.getState().stickies, vp.w, vp.h, { others, avoid: placementPenalty(vp, keepClear(vp)) });
      const id = newId();
      const r: Reservation = { id, ...spot, rotation: Math.round(tiltFor(id) * 10) / 10 };
      store.setState({ reservations: { ...st.reservations, [k]: r } });
      return r;
    },

    /**
     * Deliver a finished `Sticky` statement. With `replaces` naming an existing
     * study sticky, swap its text and colour in place; otherwise add a new one
     * at the reserved spot. Returns the sticky's id, or null if nothing landed.
     */
    deliverSticky(statement: string, d: StickyDelivery): string | null {
      const k = key(statement);
      const g = store.getState().generation;
      if (!k || !g) return null;
      const props = { text: d.text, color: d.color, replaces: d.replaces };
      const stand = standing(k, props);
      if (stand === "same") return null;
      const reserved = store.getState().reservations[k] ?? null; // read before the ledger drops it
      const text = truncate(d.text ?? "");
      const b = board.getState();
      if (stand === "late") {
        // Catch up the sticky it landed as, unless the user has changed it since.
        markDelivered(k, props);
        const id = store.getState().landed[k];
        const target = b.stickies.find((s) => s.id === id && s.kind === "study");
        if (!target || target.text !== landedText[k] || !text.trim()) return null;
        board.setState({
          stickies: b.stickies.map((s) => (s.id === target.id ? { ...s, text, color: d.color ? color(d.color) : s.color } : s)),
        });
        b.requestFit(target.id);
        landedText[k] = text;
        markDelivered(k, props, target.id);
        return target.id;
      }
      // A Patch rewrote this statement: update the sticky it landed as, where it sits.
      const previous = stand === "rewritten" ? store.getState().landed[k] : undefined;
      const replaces = d.replaces ?? (previous && b.stickies.some((s) => s.id === previous && s.kind === "study") ? previous : undefined);
      markDelivered(k, props);
      if (!text.trim()) return null;

      if (replaces) {
        // The Vibe sticky holds the user's words; the model never rewrites it.
        const target = b.stickies.find((s) => s.id === replaces && s.kind === "study");
        if (target) {
          board.setState({
            stickies: b.stickies.map((s) =>
              s.id === target.id
                ? { ...s, text, color: d.color ? color(d.color) : s.color, origin: "model", temporary: g.temporary && s.temporary }
                : s,
            ),
          });
          b.requestFit(target.id);
          landedText[k] = text;
          markDelivered(k, props, target.id);
          return target.id;
        }
        // Unknown id: deliver as a new sticky, so nothing is lost.
      }

      const already = onBoard(statement);
      if (already) {
        // Back in the same scene: its sticky is still here, as you left it.
        markDelivered(k, props, already);
        return null;
      }
      if (b.stickies.length >= MAX_STICKIES) {
        b.notify(`The board is full (${MAX_STICKIES} stickies), so a new sticky couldn't land. Delete one to make room.`);
        return null;
      }
      const vp = viewport();
      const spot: Reservation =
        reserved ??
        (() => {
          const id = newId();
          return {
            id,
            ...freeSpot(b.stickies, vp.w, vp.h, { avoid: placementPenalty(vp, keepClear(vp)) }),
            rotation: Math.round(tiltFor(id) * 10) / 10,
          };
        })();
      const sticky = {
        id: g.scene ? sceneStickyId(g.scene, statement) : spot.id,
        kind: "study" as const,
        origin: "model" as const,
        text,
        color: color(d.color),
        x: spot.x,
        y: spot.y,
        w: DEFAULT_W,
        h: DEFAULT_H,
        rotation: spot.rotation,
        room: roomKeyOf(g),
        ...(g.temporary ? { temporary: true } : {}),
      };
      board.setState({ stickies: [...b.stickies, sticky] });
      b.requestFit(sticky.id);
      landedText[k] = text;
      markDelivered(k, props, sticky.id);
      return sticky.id;
    },

    /**
     * Deliver a finished `Timer` statement: a stopped timer of that length
     * (and label) lands whole at a free spot. Widgets don't type in.
     * Returns the sticky's id, or null if nothing landed.
     */
    deliverTimer(statement: string, d: { minutes: number; label?: string }): string | null {
      const k = key(statement);
      const g = store.getState().generation;
      if (!k || !g) return null;
      const props = { minutes: d.minutes, label: d.label };
      const stand = standing(k, props);
      if (stand === "same") return null;
      markDelivered(k, props);
      const b = board.getState();
      // A Patch rewrote this timer: relabel it, and change its length only if it isn't running.
      const previous =
        stand === "rewritten" || stand === "late"
          ? b.stickies.find((s) => s.id === store.getState().landed[k] && s.kind === "timer")
          : undefined;
      if (previous) {
        const running = previous.timer?.endsAt != null;
        board.setState({
          stickies: b.stickies.map((s) =>
            s.id === previous.id
              ? {
                  ...s,
                  text: truncate((d.label ?? "").trim()),
                  ...(running || !Number.isFinite(d.minutes) ? {} : { timer: makeTimer(d.minutes) }),
                }
              : s,
          ),
        });
        markDelivered(k, props, previous.id);
        return previous.id;
      }
      const already = onBoard(statement);
      if (already) {
        markDelivered(k, props, already);
        return null;
      }
      if (b.stickies.length >= MAX_STICKIES) {
        b.notify(`The board is full (${MAX_STICKIES} stickies), so a timer couldn't land. Delete one to make room.`);
        return null;
      }
      const vp = viewport();
      const id = g.scene ? sceneStickyId(g.scene, statement) : newId();
      // Clear of stickies still streaming in (their reserved spots), too.
      const others = Object.values(store.getState().reservations).map((r) => ({
        x: r.x,
        y: r.y,
        w: (DEFAULT_W / vp.w) * 100,
        h: (DEFAULT_H / vp.h) * 100,
      }));
      const spot = freeSpot(b.stickies, vp.w, vp.h, { others, avoid: placementPenalty(vp, keepClear(vp)) });
      const sticky = {
        id,
        kind: "timer" as const,
        origin: "model" as const,
        text: truncate((d.label ?? "").trim()),
        color: "sky" as const,
        ...spot,
        w: DEFAULT_W,
        h: DEFAULT_H,
        rotation: Math.round(tiltFor(id) * 10) / 10,
        timer: makeTimer(Number.isFinite(d.minutes) ? d.minutes : undefined),
        room: roomKeyOf(g),
        ...(g.temporary ? { temporary: true } : {}),
      };
      board.setState({ stickies: [...b.stickies, sticky] });
      markDelivered(k, props, id);
      return id;
    },

    /**
     * Deliver a finished `Countdown` statement: its dated events land whole at
     * a free spot. With `replaces` naming one of the user's countdowns, or when
     * a Patch rewrites the statement, that countdown is updated in place (its
     * title kept when the new one is blank). An event without a real date is
     * kept as "no date yet", but a new countdown lands only once one has a date.
     * Returns the sticky's id, or null if nothing landed.
     */
    deliverCountdown(statement: string, d: { title?: string; events: readonly CountdownEvent[]; replaces?: string }): string | null {
      const k = key(statement);
      const g = store.getState().generation;
      if (!k || !g) return null;
      const events = cleanEvents(d.events);
      const title = truncate((d.title ?? "").trim());
      const props = { title, events, replaces: d.replaces };
      const stand = standing(k, props);
      if (stand === "same") return null;
      const b = board.getState();
      const isCountdown = (id: string | undefined) => (id ? b.stickies.find((s) => s.id === id && s.kind === "countdown") : undefined);
      const target =
        isCountdown(d.replaces) ?? (stand === "rewritten" || stand === "late" ? isCountdown(store.getState().landed[k]) : undefined);
      if (target) {
        markDelivered(k, props, target.id);
        if (!events.length) return null;
        board.setState({
          stickies: b.stickies.map((s) =>
            s.id === target.id
              ? { ...s, text: title || s.text, countdown: makeCountdown(events), origin: "model", temporary: g.temporary && s.temporary }
              : s,
          ),
        });
        b.requestFit(target.id);
        return target.id;
      }
      // Nothing to count yet: wait (a later render may bring its dates).
      if (!hasDatedEvent(events)) return null;
      markDelivered(k, props);
      const already = onBoard(statement);
      if (already) {
        markDelivered(k, props, already);
        return null;
      }
      if (b.stickies.length >= MAX_STICKIES) {
        b.notify(`The board is full (${MAX_STICKIES} stickies), so a countdown couldn't land. Delete one to make room.`);
        return null;
      }
      const vp = viewport();
      const id = g.scene ? sceneStickyId(g.scene, statement) : newId();
      const others = Object.values(store.getState().reservations).map((r) => ({
        x: r.x,
        y: r.y,
        w: (DEFAULT_W / vp.w) * 100,
        h: (DEFAULT_H / vp.h) * 100,
      }));
      const spot = freeSpot(b.stickies, vp.w, vp.h, { others, avoid: placementPenalty(vp, keepClear(vp)) });
      const sticky = {
        id,
        kind: "countdown" as const,
        origin: "model" as const,
        text: title,
        color: "blush" as const,
        ...spot,
        w: DEFAULT_W,
        h: DEFAULT_H,
        rotation: Math.round(tiltFor(id) * 10) / 10,
        countdown: makeCountdown(events),
        room: roomKeyOf(g),
        ...(g.temporary ? { temporary: true } : {}),
      };
      board.setState({ stickies: [...b.stickies, sticky] });
      b.requestFit(id);
      markDelivered(k, props, id);
      return id;
    },

    /**
     * Deliver a finished `Remove` statement: delete those study stickies, with
     * one Undo. The Vibe sticky and unknown ids are skipped. Returns the ids removed.
     */
    deliverRemove(statement: string, ids: readonly string[]): string[] {
      const k = key(statement);
      if (!k) return [];
      const props = { ids: [...ids] };
      // Deleting is never redone within a stream, even if its props arrive late.
      const stand = standing(k, props);
      if (stand === "same" || stand === "late") return [];
      markDelivered(k, props);
      return board.getState().removeMany(ids, (n) => (n === 1 ? "The AI removed a sticky." : `The AI removed ${n} stickies.`));
    },
  };
}

/** The app's one delivery channel, onto the app's one Board. */
export const delivery = createDelivery(boardStore);

export function useDelivery<T>(selector: (s: DeliveryState) => T): T {
  return useStore(delivery.store, selector);
}

/** Tell the delivery channel which statements of `text` have finished streaming. */
export function useDeliveryFeed(text: string, streaming: boolean): void {
  useEffect(() => {
    delivery.setComplete(completeStatements(text, streaming));
  }, [text, streaming]);
}

/**
 * Board summary for the model: today's date (the user's own), the ids it may
 * pass to `replaces` or `Remove`, and the Vibe sticky's text (the user's last
 * request). Temporary stickies are left out (they're about to be swept by the
 * next room).
 */
export function boardContext(list = boardStore.getState().stickies, today = localDate(new Date())): string {
  const PER_STICKY = 500,
    TOTAL = 6000;
  const firstLine = (t: string) =>
    t
      .split("\n")
      .find((l) => l.trim())
      ?.trim()
      .slice(0, 80) ?? "";
  const vibe = list.find((s) => s.kind === "vibe");
  const study = list.filter((s) => s.kind === "study" && !s.temporary && s.text.trim());
  const timers = list.filter((s) => s.kind === "timer" && !s.temporary);
  const countdowns = list.filter((s) => s.kind === "countdown" && !s.temporary);
  const lines = [`Today is ${today} (the user's own date).`, "Current board:"];
  if (vibe?.text.trim()) lines.push(`- Vibe sticky (the user's request; not yours to change): ${firstLine(vibe.text)}`);
  if (timers.length) {
    lines.push(
      "The user's timers (id, length, label). Leave them alone: never rewrite or Remove a timer unless the user explicitly asks to delete it.",
    );
    for (const t of timers)
      lines.push(`- ${t.id}: ${t.timer?.minutes ?? "?"} min${t.text.trim() ? `, ${JSON.stringify(t.text.trim())}` : ""}`);
  }
  if (countdowns.length) {
    lines.push(
      "The user's countdowns (id, title, events). To add or change a date, rewrite that countdown with its id as `replaces`, listing every event it already has plus the new one. Never Remove a countdown unless the user explicitly asks.",
    );
    for (const c of countdowns) {
      const events = (c.countdown?.events ?? []).map((e) => `${JSON.stringify(e.label)} ${e.date || "(no date yet)"}`).join(", ");
      lines.push(`- ${c.id}: ${JSON.stringify(c.text.trim())}: ${events || "no dates yet"}`);
    }
  }
  if (!study.length) {
    lines.push("No study stickies yet.");
    return lines.join("\n");
  }
  lines.push(
    "Study stickies (id, color, text). To change one, rewrite it with its id as `replaces`, keeping everything the user didn't ask to change. To delete, `Remove` its id.",
  );
  let budget = TOTAL;
  for (const s of study) {
    // Full text while it fits (so a rewrite can keep it), else just the first line.
    const full = s.text.length <= PER_STICKY && budget >= s.text.length ? s.text : null;
    const shown = full ?? `${firstLine(s.text)} …(longer; ask the user before rewriting it)`;
    budget -= shown.length;
    lines.push(`- ${s.id} (${s.color}): ${JSON.stringify(shown)}`);
  }
  return lines.join("\n");
}
