/**
 * PROTOTYPE (mcp-app branch): the Board as the host's AI sees and moves it.
 * Positions stay in the Board's own units (x, y: % of the Board from its
 * top-left; w, h: px at full size), so nothing here rewrites the saved layout
 * beyond what's asked. Pure, so it's unit-tested.
 */

import { clamp, stickyHeadline, stickyLabel, tidyLayout, type BoardSticky, type Rect } from "@cozytopia/room/board/model";

export interface BoardBox {
  /** The Board's size on screen, in CSS px. */
  w: number;
  h: number;
  /** How big stickies are drawn here (1 on a desktop; smaller in a narrow frame). */
  scale: number;
}

export interface StickyView {
  id: string;
  kind: string;
  label: string;
  headline: string;
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  /** Stacking order: 1 is at the back. */
  z: number;
}

const round = (n: number) => Math.round(n * 10) / 10;

/** The study stickies (not the request slip's `vibe` entry), in stacking order. */
export const studyStickies = (list: readonly BoardSticky[]) => list.filter((s) => s.kind !== "vibe");

export function boardView(list: readonly BoardSticky[]): StickyView[] {
  return studyStickies(list).map((s, i) => ({
    id: s.id,
    kind: s.kind,
    label: stickyLabel(s),
    headline: stickyHeadline(s),
    text: s.text,
    x: round(s.x),
    y: round(s.y),
    w: s.w,
    h: s.h,
    rotation: round(s.rotation),
    z: i + 1,
  }));
}

/** Each sticky's rect as drawn, in % of the Board. */
function drawnRect(s: Pick<BoardSticky, "x" | "y" | "w" | "h">, box: BoardBox): Rect {
  return { x: s.x, y: s.y, w: ((s.w * box.scale) / box.w) * 100, h: ((s.h * box.scale) / box.h) * 100 };
}

/** Pairs of stickies that overlap as drawn here, by more than a sliver. */
export function overlaps(list: readonly BoardSticky[], box: BoardBox): [string, string][] {
  const s = studyStickies(list);
  const out: [string, string][] = [];
  for (let i = 0; i < s.length; i++) {
    for (let j = i + 1; j < s.length; j++) {
      const a = drawnRect(s[i]!, box),
        b = drawnRect(s[j]!, box);
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (ox > 0.5 && oy > 0.5) out.push([s[i]!.id, s[j]!.id]);
    }
  }
  return out;
}

/** Stickies off the Board as drawn here (partly or wholly). */
export function offBoard(list: readonly BoardSticky[], box: BoardBox): string[] {
  return studyStickies(list)
    .filter((s) => {
      const r = drawnRect(s, box);
      return r.x < 0 || r.y < 0 || r.x + r.w > 100.5 || r.y + r.h > 100.5;
    })
    .map((s) => s.id);
}

export interface Move {
  id: string;
  x?: number;
  y?: number;
  rotation?: number;
  /** "front" or "back" of the stack. */
  layer?: "front" | "back";
}

/** Apply moves: only the fields given change. Unknown ids are reported, not guessed. */
export function applyMoves(
  list: readonly BoardSticky[],
  moves: readonly Move[],
): { stickies: BoardSticky[]; moved: string[]; unknown: string[] } {
  const byId = new Map(list.map((s) => [s.id, s]));
  let out = [...list];
  const moved: string[] = [];
  const unknown: string[] = [];
  for (const m of moves) {
    const s = byId.get(m.id);
    if (!s || s.kind === "vibe") {
      unknown.push(m.id);
      continue;
    }
    const next = {
      ...s,
      ...(m.x !== undefined ? { x: clamp(m.x, 0, 98) } : {}),
      ...(m.y !== undefined ? { y: clamp(m.y, 0, 98) } : {}),
      ...(m.rotation !== undefined ? { rotation: clamp(m.rotation, -30, 30) } : {}),
    };
    byId.set(s.id, next);
    out = out.map((o) => (o.id === s.id ? next : o));
    if (m.layer) {
      out = out.filter((o) => o.id !== s.id);
      out = m.layer === "front" ? [...out, next] : [next, ...out];
    }
    moved.push(s.id);
  }
  return { stickies: out, moved, unknown };
}

/**
 * Tidy the Board in a chosen order: the ids in `order` first, as given, then
 * every other sticky in its stacking order. Rows by real (drawn) size, straight,
 * stepping around `avoid` (the window glass). Returns the new list.
 */
export function arrange(
  list: readonly BoardSticky[],
  box: BoardBox,
  order: readonly string[] = [],
  avoid?: (r: Rect) => number,
): { stickies: BoardSticky[]; unknown: string[] } {
  const known = new Set(studyStickies(list).map((s) => s.id));
  const unknown = order.filter((id) => !known.has(id));
  const first = order.filter((id) => known.has(id));
  const rank = new Map(first.map((id, i) => [id, i]));
  const sorted = [...studyStickies(list)].sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
  // tidyLayout sizes in Board px: a sticky drawn at `scale` takes w·scale of a Board box.w wide.
  const layout = tidyLayout(
    sorted.map((s) => ({ ...s, w: s.w * box.scale, h: s.h * box.scale })),
    box.w,
    box.h,
    avoid,
  );
  return { stickies: list.map((s) => (layout[s.id] ? { ...s, ...layout[s.id] } : s)), unknown };
}
