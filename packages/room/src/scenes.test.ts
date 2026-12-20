import { describe, expect, it } from "vitest";
import type { BoardSticky } from "./board/model";
import { RECORDED_SCENES, sceneProgramOver } from "./scenes";

const maui = RECORDED_SCENES.find((s) => s.id === "foggy-bay")!;
const sticky = (over: Partial<BoardSticky>): BoardSticky => ({
  id: "s",
  kind: "study",
  origin: "user",
  text: "x",
  color: "butter",
  x: 0,
  y: 0,
  w: 10,
  h: 10,
  rotation: 0,
  ...over,
});
const statements = (program: string) => program.split("\n").filter((l) => /=\s*(Sticky|Timer|Countdown)\(/.test(l));

describe("sceneProgramOver", () => {
  it("plays a quick scene's own stickies on a Board with no System", () => {
    const board = [sticky({ id: "vibe", kind: "vibe" }), sticky({ id: "mine", text: "my list" })];
    expect(statements(sceneProgramOver(maui.program, board))).toHaveLength(4);
  });

  it("plays only the room, weather and band over a System, so the plan stays the one thing on the wall", () => {
    const board = [sticky({ id: "vibe", kind: "vibe" }), sticky({ id: "today", plan: { part: "today" } })];
    const program = sceneProgramOver(maui.program, board);
    expect(statements(program)).toEqual([]);
    expect(program).toContain("board = Board([])");
    expect(program).toContain('Scene("hana-kai-veranda"');
  });
});
