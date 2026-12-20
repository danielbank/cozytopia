import { describe, expect, it } from "vitest";
import { makeSticky, tidyLayout, type BoardSticky, type Rect } from "./model";

const sticky = (id: string, w: number, h: number, rotation = 4): BoardSticky => ({ ...makeSticky({ text: id }), id, w, h, rotation });
const BOARD = { w: 1440, h: 900 };
const px = (r: { x: number; y: number }, s: BoardSticky) => ({
  l: (r.x / 100) * BOARD.w,
  t: (r.y / 100) * BOARD.h,
  r: (r.x / 100) * BOARD.w + s.w,
  b: (r.y / 100) * BOARD.h + s.h,
});

describe("Tidy", () => {
  it("sets every sticky straight", () => {
    const out = tidyLayout([sticky("a", 220, 200, 3.2), sticky("b", 220, 200, -2)], BOARD.w, BOARD.h);
    expect(Object.values(out).map((o) => o.rotation)).toEqual([0, 0]);
  });

  it("lines them up in a top-aligned row, in order, by their real sizes", () => {
    const list = [sticky("a", 220, 200), sticky("b", 480, 300), sticky("c", 220, 120)];
    const out = tidyLayout(list, BOARD.w, BOARD.h);
    const [a, b, c] = list.map((s) => px(out[s.id], s));
    expect(a.t).toBeCloseTo(b.t);
    expect(b.t).toBeCloseTo(c.t);
    expect(b.l - a.r).toBeCloseTo(16);
    expect(c.l - b.r).toBeCloseTo(16);
  });

  it("wraps to a new row below the tallest of the row above", () => {
    const list = [sticky("a", 600, 300), sticky("b", 600, 200), sticky("c", 600, 200)];
    const out = tidyLayout(list, BOARD.w, BOARD.h);
    const [a, , c] = list.map((s) => px(out[s.id], s));
    expect(c.l).toBeCloseTo(a.l);
    expect(c.t - a.b).toBeCloseTo(16);
  });

  it("steps around what it should avoid, and never overlaps", () => {
    const glass: Rect = { x: 20, y: 0, w: 40, h: 60 };
    const avoid = (r: Rect) =>
      Math.max(0, Math.min(r.x + r.w, glass.x + glass.w) - Math.max(r.x, glass.x)) *
      Math.max(0, Math.min(r.y + r.h, glass.y + glass.h) - Math.max(r.y, glass.y));
    const list = ["a", "b", "c", "d"].map((id) => sticky(id, 220, 200));
    const out = tidyLayout(list, BOARD.w, BOARD.h, avoid);
    for (const s of list) expect(avoid({ ...out[s.id], w: (s.w / BOARD.w) * 100, h: (s.h / BOARD.h) * 100 })).toBe(0);
    const boxes = list.map((s) => px(out[s.id], s));
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++)
        expect(boxes[i].r <= boxes[j].l || boxes[j].r <= boxes[i].l || boxes[i].b <= boxes[j].t || boxes[j].b <= boxes[i].t).toBe(true);
  });
});
