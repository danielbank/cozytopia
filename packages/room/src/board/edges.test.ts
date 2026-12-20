import { describe, expect, it } from "vitest";
import { edgeAt, edgeResize, type EdgeStart } from "./edges";
import { MAX_SIZE, MIN_SIZE } from "./model";

const board = { width: 1000, height: 500 };
const at = (ex: -1 | 0 | 1, ey: 0 | 1, angle = 0): EdgeStart => ({ ex, ey, x0: 10, y0: 20, w0: 200, h0: 160, angle });

describe("edgeAt", () => {
  it("finds the sides, the bottom and the bottom corners, and leaves the middle and the top to dragging", () => {
    expect(edgeAt(3, 80, 200, 160, 10)).toEqual({ ex: -1, ey: 0 });
    expect(edgeAt(196, 80, 200, 160, 10)).toEqual({ ex: 1, ey: 0 });
    expect(edgeAt(100, 155, 200, 160, 10)).toEqual({ ex: 0, ey: 1 });
    expect(edgeAt(5, 155, 200, 160, 10)).toEqual({ ex: -1, ey: 1 });
    expect(edgeAt(190, 150, 200, 160, 10)).toEqual({ ex: 1, ey: 1 });
    expect(edgeAt(100, 80, 200, 160, 10)).toBeNull();
    expect(edgeAt(3, 8, 200, 160, 10)).toBeNull();
  });

  it("counts a point just outside the paper, and lets a small sticky's sides run most of its height", () => {
    expect(edgeAt(-8, 40, 70, 70, 16)).toEqual({ ex: -1, ey: 0 });
    expect(edgeAt(78, 30, 70, 70, 16)).toEqual({ ex: 1, ey: 0 });
    expect(edgeAt(35, 80, 70, 70, 16)).toEqual({ ex: 0, ey: 1 });
    expect(edgeAt(-6, 76, 70, 70, 16)).toEqual({ ex: -1, ey: 1 });
  });
});

describe("edgeResize", () => {
  it("the right side widens it and nothing else moves", () => {
    expect(edgeResize(at(1, 0), 40, 25, board)).toEqual({ w: 240, h: 160, x: 10, y: 20 });
  });

  it("the left side widens it to the left: the right side stays put", () => {
    const f = edgeResize(at(-1, 0), -40, 0, board);
    expect(f.w).toBe(240);
    expect(f.x).toBeCloseTo(6);
    expect((f.x / 100) * 1000 + f.w).toBeCloseTo(100 + 200);
  });

  it("the bottom grows only the height; a bottom corner grows both", () => {
    expect(edgeResize(at(0, 1), 30, 20, board)).toEqual({ w: 200, h: 180, x: 10, y: 20 });
    const c = edgeResize(at(-1, 1), -20, 20, board);
    expect([c.w, c.h]).toEqual([220, 180]);
    expect(c.x).toBeCloseTo(8);
    expect(c.y).toBeCloseTo(20);
  });

  it("stops at the size limits", () => {
    expect(edgeResize(at(1, 1), 5000, 5000, board)).toMatchObject({ w: MAX_SIZE, h: MAX_SIZE });
    expect(edgeResize(at(1, 1), -5000, -5000, board)).toMatchObject({ w: MIN_SIZE, h: MIN_SIZE });
  });

  it("on a tilted sticky, follows its own axes and keeps the far side where it was", () => {
    // Turned 90°: its right side faces down the screen.
    const f = edgeResize(at(1, 0, 90), 0, 50, board);
    expect(f.w).toBe(250);
    // Its left side (the far one) is where it was: the centre moved 25 px down the screen.
    const cy0 = 0.2 * 500 + 80,
      cy = (f.y / 100) * 500 + 80;
    expect(cy - cy0).toBeCloseTo(25);
  });

  it("a phone's limit lets a sticky grow past the desktop size, up to its own limit", () => {
    expect(edgeResize(at(1, 0), 1000, 0, board, 0.5, 760).w).toBe(760);
  });

  it("on a Board drawn smaller, a screen pixel is worth more stored pixels", () => {
    expect(edgeResize(at(1, 0), 20, 0, board, 0.5).w).toBe(240);
  });
});
