import { describe, expect, it } from "vitest";
import { pinchFrame, type PinchStart } from "./pinch";
import { MAX_SIZE, MIN_SIZE } from "./model";

const board = { width: 1000, height: 500 };
const start: PinchStart = { a: { x: 100, y: 100 }, b: { x: 200, y: 100 }, w0: 200, h0: 160, r0: 20, x0: 10, y0: 10 };

describe("pinchFrame", () => {
  it("leaves the sticky alone when the fingers don't move", () => {
    expect(pinchFrame(start, start.a, start.b, board)).toEqual({ w: 200, h: 160, rotation: 20, snapped: false, x: 10, y: 10 });
  });

  it("spreading the fingers grows it in proportion, from the middle", () => {
    const f = pinchFrame(start, { x: 75, y: 100 }, { x: 225, y: 100 }, board);
    expect([f.w, f.h]).toEqual([300, 240]);
    // 100 px wider and 80 px taller, so the corner moves up-left by half of that.
    expect(f.x).toBeCloseTo(10 - 50 / 10);
    expect(f.y).toBeCloseTo(10 - 40 / 5);
  });

  it("stops at the size limits without changing the proportions", () => {
    const big = pinchFrame(start, { x: -1000, y: 100 }, { x: 1000, y: 100 }, board);
    expect(big.w).toBe(MAX_SIZE);
    expect(big.h).toBe(Math.round((160 * MAX_SIZE) / 200));
    const small = pinchFrame(start, { x: 149, y: 100 }, { x: 151, y: 100 }, board);
    expect(small.h).toBe(MIN_SIZE);
    expect(small.w).toBe(Math.round((200 * MIN_SIZE) / 160));
  });

  it("twisting rotates it, snapping near a right angle", () => {
    // A quarter turn of the fingers: 20° + 90° = 110°, not near a snap.
    expect(pinchFrame(start, { x: 150, y: 50 }, { x: 150, y: 150 }, board).rotation).toBeCloseTo(110);
    // About 68° more lands within the snap of 90°.
    const t = (68 * Math.PI) / 180;
    const f = pinchFrame(
      start,
      { x: 150 - 50 * Math.cos(t), y: 100 - 50 * Math.sin(t) },
      { x: 150 + 50 * Math.cos(t), y: 100 + 50 * Math.sin(t) },
      board,
    );
    expect(f).toMatchObject({ rotation: 90, snapped: true });
  });

  it("on a scaled-down Board, grows from the middle in on-screen pixels", () => {
    const f = pinchFrame(start, { x: 75, y: 100 }, { x: 225, y: 100 }, board, 0.5);
    expect([f.w, f.h]).toEqual([300, 240]);
    expect(f.x).toBeCloseTo(10 - 25 / 10);
    expect(f.y).toBeCloseTo(10 - 20 / 5);
  });

  it("follows the point between the fingers", () => {
    const f = pinchFrame(start, { x: 200, y: 150 }, { x: 300, y: 150 }, board);
    expect(f.x).toBeCloseTo(10 + 100 / 10);
    expect(f.y).toBeCloseTo(10 + 50 / 5);
  });
});
