import { describe, expect, it } from "vitest";
import { guidesFor, snapMove, snapResize, type Box } from "./guides";

const other: Box = { l: 100, t: 100, w: 200, h: 100 }; // x lines 100/200/300, y lines 100/150/200

describe("dragging", () => {
  it("snaps a near left edge to another's left edge", () => {
    const { box, guides } = snapMove({ l: 104, t: 400, w: 150, h: 80 }, [other]);
    expect(box.l).toBe(100);
    expect(box.t).toBe(400);
    expect(guides).toEqual([{ axis: "v", at: 100, from: 100, to: 480 }]);
  });
  it("snaps centers, and each axis on its own", () => {
    const { box } = snapMove({ l: 147, t: 113, w: 100, h: 80 }, [other]); // center-x 197 → 200, center-y 153 → 150
    expect(box.l + box.w / 2).toBe(200);
    expect(box.t + box.h / 2).toBe(150);
  });
  it("snaps a bottom edge to another's top (stacking)", () => {
    const { box } = snapMove({ l: 500, t: 15, w: 100, h: 80 }, [other]); // bottom 95 → 100
    expect(box.t + box.h).toBe(100);
  });
  it("leaves it alone past the threshold", () => {
    const b = { l: 110, t: 400, w: 150, h: 80 };
    expect(snapMove(b, [other]).box).toEqual(b);
  });
  it("picks the nearest of several", () => {
    const { box } = snapMove({ l: 303, t: 400, w: 100, h: 80 }, [other, { l: 301, t: 0, w: 50, h: 50 }]);
    expect(box.l).toBe(301);
  });
});

describe("resizing", () => {
  it("snaps only the moving side; the far side stays", () => {
    const { box, guides } = snapResize({ l: 0, t: 300, w: 296, h: 100 }, { ex: 1, ey: 0 }, [other], 140);
    expect(box).toEqual({ l: 0, t: 300, w: 300, h: 100 });
    expect(guides).toEqual([{ axis: "v", at: 300, from: 100, to: 400 }]);
  });
  it("snaps a left side, keeping the right where it was", () => {
    const { box } = snapResize({ l: 196, t: 300, w: 300, h: 100 }, { ex: -1, ey: 0 }, [other], 140);
    expect(box.l).toBe(200);
    expect(box.l + box.w).toBe(496);
  });
  it("snaps the bottom", () => {
    const { box } = snapResize({ l: 400, t: 0, w: 200, h: 147 }, { ex: 0, ey: 1 }, [other], 140);
    expect(box.h).toBe(150);
  });
  it("never goes under the minimum size", () => {
    const { box } = snapResize({ l: 0, t: 0, w: 145, h: 200 }, { ex: -1, ey: 0 }, [{ l: 6, t: 500, w: 100, h: 100 }], 140);
    expect(box.w).toBe(145);
  });
});

describe("guidesFor", () => {
  it("draws nothing when nothing lines up", () => expect(guidesFor({ l: 500, t: 500, w: 10, h: 10 }, [other])).toEqual([]));
});
