/**
 * The Board store: the stickies (in z-order, last on top) plus a little
 * transient UI state (which sticky is being edited, the current notice).
 * Only `stickies` is persisted.
 */

import { createStore, type StateCreator, type StoreApi } from "zustand/vanilla";
import { useStore } from "zustand";
import { isEmptyHand, type HandSettings, type Look } from "../vibeSettings";
import {
  MAX_STORED,
  MAX_STICKIES,
  MIN_SIZE,
  clamp,
  makeSticky,
  makeVibe,
  newId,
  normalizeAngle,
  normalizeBoard,
  sceneOf,
  tickedCount,
  toggleTask,
  truncate,
  untickAll,
  type BoardSticky,
  type PlanMeta,
} from "./model";
import { makeCountdown, type CountdownState } from "./countdown";
import { makeTimer, type TimerState } from "./timer";
import { sanitizeJam } from "./jam";

interface Notice {
  id: number;
  msg: string;
  undo?: () => void;
  /** How long it stays, when longer than the usual. */
  ms?: number;
}

export interface BoardState {
  stickies: BoardSticky[];
  editing: string | null;
  notice: Notice | null;
  /** Stickies whose height should grow to fit their text on next layout (not saved). */
  fitting: string[];
  /** The Room on screen (see `roomKeyOf` in delivery): new stickies are stamped with it. Not saved. */
  room: string | null;
  /** A Room started (or, with null, was left). */
  setRoom: (room: string | null) => void;
  /**
   * A Room link's stickies join the Board, stamped with the Room on screen.
   * Never replaces any: one already here with the same text (the same id, or
   * from a link before) is skipped. One whose id is taken by a different
   * sticky, or is a quick scene's (which another scene would put away), lands
   * under a new id.
   */
  arrive: (list: readonly BoardSticky[]) => void;
  /** Replace everything (load from storage, another tab). Local temporary stickies stay. */
  hydrate: (list: BoardSticky[]) => void;
  /** Add a sticky (or, with `kind: "timer"`, a timer) on top. Rejected when the Board is full. */
  add: (patch?: Partial<BoardSticky>) => { ok: true; id: string } | { ok: false; reason: "full" };
  /** A user change: it also makes a temporary sticky permanent. */
  update: (id: string, patch: Partial<Omit<BoardSticky, "id" | "kind">>) => void;
  /** Delete a study sticky (the Vibe sticky can't be deleted), with Undo in the notice. */
  remove: (id: string) => boolean;
  /**
   * Delete several study stickies at once with one Undo that restores them all
   * in place. The Vibe sticky and unknown ids are skipped. Returns the ids removed.
   */
  removeMany: (ids: readonly string[], msg?: (n: number) => string) => string[];
  toFront: (id: string) => void;
  toggleTask: (id: string, line: number) => void;
  /**
   * Untick every checklist item on a sticky, with an Undo. On Today, the
   * "Tomorrow, first" line becomes its first Must.
   */
  startFresh: (id: string) => void;
  /** Change a System sticky's extras (tuck its why line, edit it). */
  setPlan: (id: string, patch: Partial<PlanMeta>) => void;

  /** A timer's new state (start, pause, reset, length, finished). */
  setTimer: (id: string, timer: TimerState) => void;
  setCountdown: (id: string, countdown: CountdownState) => void;
  setVibeText: (text: string) => void;
  /** The room settings set by hand, kept on the request slip's record. */
  setVibeSettings: (settings: HandSettings) => void;
  /** Where the room is panned to, kept on the request slip's record beside its settings. */
  setVibeLook: (look: Look) => void;
  /** Drop every temporary sticky (the room changed). */
  sweepTemporary: () => void;
  requestFit: (id: string) => void;
  fitted: (id: string) => void;
  setEditing: (id: string | null) => void;
  /** `ms`: how long it stays (default: 3 s, or 5 s with an Undo). */
  notify: (msg: string, undo?: () => void, ms?: number) => void;
  dismiss: (id: number) => void;
}

/** Keep every value in range, whoever wrote it. */
function tidy(s: BoardSticky): BoardSticky {
  return {
    ...s,
    text: truncate(s.text),
    x: clamp(s.x, 0, 95),
    y: clamp(s.y, 0, 95),
    w: clamp(s.w, MIN_SIZE, MAX_STORED),
    h: clamp(s.h, MIN_SIZE, MAX_STORED),
    rotation: normalizeAngle(s.rotation),
  };
}

let noticeSeq = 0;

/** `task` as the first checklist item (under a heading, if the sticky starts with one). */
function withFirstTask(text: string, task: string): string {
  const lines = text.split("\n");
  const at = lines.findIndex((l) => /^\s*([-*+]|\d+[.)])\s+\[/.test(l));
  const item = `- [ ] ${task}`;
  if (at >= 0) lines.splice(at, 0, item);
  else lines.splice(/^#/.test(lines[0] ?? "") ? 1 : 0, 0, item);
  return lines.join("\n");
}

/**
 * Every write to `stickies`, from inside the store or a `setState` outside it
 * (restoring from the trash, a delivery, a link), keeps the Board's shape: one
 * Vibe sticky and at most one Jam. See `normalizeBoard`.
 */
const keepingShape =
  (init: StateCreator<BoardState>): StateCreator<BoardState> =>
  (_set, get, api) =>
    init(keepsShape(api), get, api);

function keepsShape(api: StoreApi<BoardState>): StoreApi<BoardState>["setState"] {
  const raw = api.setState;
  const shaped = ((partial: Parameters<typeof raw>[0], replace?: boolean) =>
    raw(
      (st) => {
        const next = typeof partial === "function" ? partial(st) : partial;
        return next.stickies && next.stickies !== st.stickies ? { ...next, stickies: normalizeBoard(next.stickies) } : next;
      },
      replace as false | undefined,
    )) as StoreApi<BoardState>["setState"];
  api.setState = shaped;
  return shaped;
}

/** There's a Jam on the Board already, so `s` (a Jam coming back) can't: say so. */
export function jamInTheWay(s: BoardSticky, now: readonly BoardSticky[], notify: BoardState["notify"]): boolean {
  if (s.kind !== "jam" || !now.some((x) => x.kind === "jam")) return false;
  notify("The board already has a Jam, and a board keeps just one.");
  return true;
}

export function createBoardStore(initial: BoardSticky[] = [makeVibe()]): StoreApi<BoardState> {
  const board: StateCreator<BoardState> = (set, get) => ({
    stickies: normalizeBoard(initial),
    editing: null,
    notice: null,
    fitting: [],
    room: null,

    setRoom: (room) => set({ room }),

    arrive: (list) => {
      const room = get().room;
      const here = get().stickies;
      const ids = new Set(here.map((s) => s.id));
      const already = (s: BoardSticky) => here.some((x) => (x.id === s.id || x.fromLink) && x.kind === s.kind && x.text === s.text);
      // A Board has one Jam: a friend's lands only when there's none here, and only the first.
      let jamHere = here.some((s) => s.kind === "jam");
      const fresh = list.filter((s) => {
        if (s.kind === "vibe" || already(s)) return false;
        if (s.kind !== "jam") return true;
        if (jamHere) return false;
        return (jamHere = true);
      });
      const space = Math.max(0, MAX_STICKIES - here.length);
      const landing = fresh.slice(0, space).map((s) => {
        const id = ids.has(s.id) || sceneOf(s.id) !== null ? newId() : s.id;
        ids.add(id);
        const t: BoardSticky = { ...tidy({ ...s }), id, fromLink: true };
        delete t.temporary;
        if (room) t.room = room;
        else delete t.room;
        return t;
      });
      if (landing.length) set((st) => ({ stickies: [...st.stickies, ...landing] }));
      if (fresh.length > landing.length) {
        const n = fresh.length - landing.length;
        get().notify(
          `The board is full (${MAX_STICKIES} stickies), so ${n === 1 ? "1 sticky" : `${n} stickies`} from the link couldn't land.`,
        );
      }
    },

    hydrate: (list) =>
      set((st) => {
        const ids = new Set(list.map((s) => s.id));
        const temps = st.stickies.filter((s) => s.temporary && !ids.has(s.id));
        return { stickies: [...list.map(tidy), ...temps] };
      }),

    add: (patch = {}) => {
      if (get().stickies.length >= MAX_STICKIES) {
        get().notify(`The board is full (${MAX_STICKIES} stickies). Delete one to add another.`);
        return { ok: false, reason: "full" };
      }
      const kind = patch.kind === "timer" || patch.kind === "countdown" || patch.kind === "jam" ? patch.kind : "study";
      const room = get().room;
      const s = tidy(
        makeSticky({
          ...(room ? { room } : {}),
          ...patch,
          kind,
          ...(kind === "timer" ? { timer: patch.timer ?? makeTimer() } : {}),
          ...(kind === "countdown" ? { countdown: patch.countdown ?? makeCountdown() } : {}),
          ...(kind === "jam" ? { text: "", jam: sanitizeJam(patch.jam) } : {}),
        }),
      );
      set((st) => ({ stickies: [...st.stickies, s] }));
      return { ok: true, id: s.id };
    },

    update: (id, patch) =>
      set((st) => ({ stickies: st.stickies.map((s) => (s.id === id ? tidy({ ...s, ...patch, temporary: false }) : s)) })),

    remove: (id) => {
      const list = get().stickies;
      const index = list.findIndex((s) => s.id === id);
      const s = list[index];
      if (!s || s.kind === "vibe") return false;
      set({ stickies: list.filter((x) => x.id !== id), editing: get().editing === id ? null : get().editing });
      get().notify("Sticky deleted.", () => {
        const now = get().stickies;
        if (now.some((x) => x.id === id) || now.length >= MAX_STICKIES || jamInTheWay(s, now, get().notify)) return;
        const at = Math.min(index, now.length);
        set({ stickies: [...now.slice(0, at), s, ...now.slice(at)] });
      });
      return true;
    },

    removeMany: (ids, msg = (n) => (n === 1 ? "Sticky removed." : `${n} stickies removed.`)) => {
      const list = get().stickies;
      const wanted = new Set(ids);
      const gone = list.map((s, index) => ({ s, index })).filter(({ s }) => wanted.has(s.id) && s.kind !== "vibe");
      if (!gone.length) return [];
      const goneIds = new Set(gone.map((g) => g.s.id));
      const editing = get().editing;
      set({ stickies: list.filter((s) => !goneIds.has(s.id)), editing: editing && goneIds.has(editing) ? null : editing });
      get().notify(msg(gone.length), () => {
        let now = get().stickies;
        for (const { s, index } of gone) {
          if (now.some((x) => x.id === s.id) || now.length >= MAX_STICKIES || jamInTheWay(s, now, get().notify)) continue;
          const at = Math.min(index, now.length);
          now = [...now.slice(0, at), s, ...now.slice(at)];
        }
        set({ stickies: now });
      });
      return gone.map((g) => g.s.id);
    },

    toFront: (id) =>
      set((st) => {
        const s = st.stickies.find((x) => x.id === id);
        if (!s || st.stickies[st.stickies.length - 1]?.id === id) return st;
        return { stickies: [...st.stickies.filter((x) => x.id !== id), s] };
      }),

    toggleTask: (id, line) =>
      set((st) => ({ stickies: st.stickies.map((s) => (s.id === id ? { ...s, text: toggleTask(s.text, line), temporary: false } : s)) })),

    startFresh: (id) => {
      const s = get().stickies.find((x) => x.id === id);
      if (!s) return;
      const n = tickedCount(s.text);
      const tomorrow = s.plan?.part === "today" ? s.plan.tomorrow : undefined;
      if (!n && !tomorrow) return;
      const before = { text: s.text, plan: s.plan };
      const text = tomorrow ? withFirstTask(untickAll(s.text), tomorrow) : untickAll(s.text);
      const plan = s.plan ? { ...s.plan } : undefined;
      if (plan && tomorrow) delete plan.tomorrow;
      set((st) => ({ stickies: st.stickies.map((x) => (x.id === id ? { ...x, text: truncate(text), plan, temporary: false } : x)) }));
      const msg = tomorrow ? "Fresh start: tomorrow's first step is on top." : n === 1 ? "1 item unticked." : `${n} items unticked.`;
      get().notify(msg, () => set((st) => ({ stickies: st.stickies.map((x) => (x.id === id ? { ...x, ...before } : x)) })));
    },

    setPlan: (id, patch) =>
      set((st) => ({
        stickies: st.stickies.map((s) => (s.id === id && s.plan ? { ...s, plan: { ...s.plan, ...patch }, temporary: false } : s)),
      })),

    setTimer: (id, timer) =>
      set((st) => ({ stickies: st.stickies.map((s) => (s.id === id && s.kind === "timer" ? { ...s, timer, temporary: false } : s)) })),

    setCountdown: (id, countdown) =>
      set((st) => ({
        stickies: st.stickies.map((s) => (s.id === id && s.kind === "countdown" ? { ...s, countdown, temporary: false } : s)),
      })),

    setVibeSettings: (settings) =>
      set((st) => ({
        stickies: st.stickies.map((s) => {
          if (s.kind !== "vibe") return s;
          const next = { ...s };
          if (isEmptyHand(settings)) delete next.settings;
          else next.settings = settings;
          return next;
        }),
      })),

    setVibeLook: (look) =>
      set((st) => ({
        stickies: st.stickies.map((s) => {
          if (s.kind !== "vibe") return s;
          const next = { ...s };
          if (look === null) delete next.look;
          else next.look = look;
          return next;
        }),
      })),

    setVibeText: (text) => set((st) => ({ stickies: st.stickies.map((s) => (s.kind === "vibe" ? { ...s, text: truncate(text) } : s)) })),

    sweepTemporary: () => set((st) => (st.stickies.some((s) => s.temporary) ? { stickies: st.stickies.filter((s) => !s.temporary) } : st)),
    requestFit: (id) => set((st) => (st.fitting.includes(id) ? st : { fitting: [...st.fitting, id] })),
    fitted: (id) => set((st) => (st.fitting.includes(id) ? { fitting: st.fitting.filter((x) => x !== id) } : st)),

    setEditing: (editing) => set({ editing }),

    notify: (msg, undo, ms) => set({ notice: { id: ++noticeSeq, msg, undo, ...(ms ? { ms } : {}) } }),
    dismiss: (id) => set((st) => (st.notice?.id === id ? { notice: null } : st)),
  });
  return createStore<BoardState>(keepingShape(board));
}

/** The app's one Board. */
export const boardStore = createBoardStore();

export function useBoard<T>(selector: (s: BoardState) => T): T {
  return useStore(boardStore, selector);
}

// Dev-only: lets a browser console (or a test harness) inspect the Board.
if (typeof window !== "undefined" && process.env.NODE_ENV !== "production") {
  (window as unknown as { __cozyBoard?: typeof boardStore }).__cozyBoard = boardStore;
}
