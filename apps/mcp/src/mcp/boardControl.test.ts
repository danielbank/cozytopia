import { describe, expect, it } from "vitest";
import type { BoardSticky } from "@cozytopia/room/board/model";
import { applyMoves, arrange, boardView, offBoard, overlaps } from "./boardControl";

const sticky = (id: string, x: number, y: number, extra: Partial<BoardSticky> = {}): BoardSticky =>
  ({
    id,
    kind: "study",
    origin: "user",
    text: `## ${id}\n- [ ] a thing`,
    color: "butter",
    x,
    y,
    w: 220,
    h: 200,
    rotation: 0,
    ...extra,
  }) as BoardSticky;
const vibe = { id: "v", kind: "vibe", origin: "user", text: "", color: "butter", x: 0, y: 90, w: 220, h: 120, rotation: 0 } as BoardSticky;
const desk = { w: 1440, h: 900, scale: 1 };
const pane = { w: 560, h: 520, scale: 0.6 };

describe("the Board for the host's AI", () => {
  it("lists study stickies in stacking order, leaving out the request slip's vibe entry", () => {
    const v = boardView([vibe, sticky("a", 10, 10), sticky("b", 50, 10)]);
    expect(v.map((s) => [s.id, s.z, s.headline])).toEqual([
      ["a", 1, "a"],
      ["b", 2, "b"],
    ]);
  });

  it("finds overlaps as drawn: apart on a desktop, on top of each other in a narrow pane", () => {
    const list = [sticky("a", 10, 10), sticky("b", 30, 10)];
    expect(overlaps(list, desk)).toEqual([]);
    expect(overlaps(list, pane)).toEqual([["a", "b"]]);
  });

  it("moves only the fields given, and reports ids it doesn't know", () => {
    const r = applyMoves(
      [sticky("a", 10, 10, { rotation: 4 }), sticky("b", 50, 10)],
      [
        { id: "a", x: 2 },
        { id: "zz", y: 1 },
      ],
    );
    expect(r.stickies[0]).toMatchObject({ id: "a", x: 2, y: 10, rotation: 4 });
    expect(r.moved).toEqual(["a"]);
    expect(r.unknown).toEqual(["zz"]);
  });

  it("brings a sticky to the front of the stack", () => {
    const r = applyMoves([sticky("a", 10, 10), sticky("b", 50, 10)], [{ id: "a", layer: "front" }]);
    expect(r.stickies.map((s) => s.id)).toEqual(["b", "a"]);
  });

  it("arranges in the order asked, with nothing overlapping or off the Board, in a narrow pane", () => {
    const list = [vibe, sticky("a", 40, 40), sticky("b", 42, 42), sticky("c", 44, 44), sticky("d", 46, 46)];
    const r = arrange(list, pane, ["c", "a"]);
    expect(overlaps(r.stickies, pane)).toEqual([]);
    expect(offBoard(r.stickies, pane)).toEqual([]);
    const c = r.stickies.find((s) => s.id === "c")!,
      a = r.stickies.find((s) => s.id === "a")!;
    expect(c.y < a.y || (c.y === a.y && c.x < a.x)).toBe(true);
    expect(r.stickies.find((s) => s.id === "v")).toEqual(vibe);
  });
});
