import { describe, expect, it } from "vitest";
import { EMPTY_ROOM, effectiveSettings, type VibeSettings } from "@cozytopia/room/vibeSettings";
import { planUpdate, roomState, type Marks } from "./roomControl";

const marks: Marks = { lamps: { lamp: { bulb: "warm" }, sconce: { bulb: "cool" } }, cups: ["mug"] };
const program: VibeSettings = {
  ...EMPTY_ROOM,
  hour: 22,
  lamps: { lamp: { bulb: "warm", level: 0.7 } },
  parts: { ...EMPTY_ROOM.parts, drums: true },
};
const start = { program, hand: {}, marks, remembered: {} };

describe("update_room", () => {
  it("turns a lamp off in one call, and says it's off", () => {
    const p = planUpdate({ lamps: [{ id: "lamp", on: false }] }, start);
    expect(p.changed).toEqual(['lamp "lamp" off']);
    const lamp = roomState(effectiveSettings(program, p.hand), marks).lamps.find((l) => l.id === "lamp");
    expect(lamp).toEqual({ id: "lamp", on: false, level: 0, bulb: "warm" });
  });

  it("turns it back on at the brightness it had (0.7), handing it back to the program", () => {
    const off = planUpdate({ lamps: [{ id: "lamp", on: false }] }, start);
    const on = planUpdate({ lamps: [{ id: "lamp", on: true }] }, { ...start, hand: off.hand, remembered: off.remembered });
    expect(on.changed).toEqual(['lamp "lamp" on at 0.7']);
    expect(on.hand.lamps).toBeUndefined();
    expect(effectiveSettings(program, on.hand).lamps.lamp!.level).toBe(0.7);
  });

  it("restores a level the user set by hand, not just the program's", () => {
    const dim = planUpdate({ lamps: [{ id: "lamp", level: 0.3 }] }, start);
    const off = planUpdate({ lamps: [{ id: "lamp", on: false }] }, { ...start, hand: dim.hand, remembered: dim.remembered });
    const on = planUpdate({ lamps: [{ id: "lamp", on: true }] }, { ...start, hand: off.hand, remembered: off.remembered });
    expect(effectiveSettings(program, on.hand).lamps.lamp!.level).toBe(0.3);
  });

  it("lights a marked lamp the program left off at the usual level", () => {
    const p = planUpdate({ lamps: [{ id: "sconce", on: true }] }, start);
    expect(effectiveSettings(program, p.hand).lamps.sconce).toEqual({ bulb: "cool", level: 0.8 });
  });

  it("refuses a lamp the room doesn't have, naming the ones it does", () => {
    const p = planUpdate({ lamps: [{ id: "desk", on: false }] }, start);
    expect(p.changed).toEqual([]);
    expect(p.rejected[0]).toContain('"lamp", "sconce"');
  });

  it("refuses lamp ids that only name built-in object properties", () => {
    const p = planUpdate(
      {
        lamps: [
          { id: "constructor", on: false },
          { id: "toString", level: 0.5 },
        ],
      },
      start,
    );
    expect(p.changed).toEqual([]);
    expect(p.rejected).toHaveLength(2);
    expect(p.hand).toEqual({});
  });

  it("says when nothing needed changing", () => {
    const off = planUpdate({ lamps: [{ id: "lamp", on: false }] }, start);
    const again = planUpdate({ lamps: [{ id: "lamp", on: false }] }, { ...start, hand: off.hand, remembered: off.remembered });
    expect(again.changed).toEqual([]);
    expect(again.unchanged).toEqual(['lamp "lamp" is already off']);
  });

  it("warns that painted light stays in daylight, but not after dark", () => {
    expect(planUpdate({ lamps: [{ id: "lamp", on: false }] }, { ...start, program: { ...program, hour: 13 } }).notes[0]).toContain(
      "daytime",
    );
    expect(planUpdate({ lamps: [{ id: "lamp", on: false }] }, start).notes[0]).toContain("night shade now covers");
  });

  it("changes plain settings through the Snapshot's own sanitizer (clamped)", () => {
    const p = planUpdate({ hour: 30, rain: 0.6, players: { drums: false } }, start);
    expect(p.hand).toMatchObject({ hour: 24, rain: 0.6, parts: { drums: false } });
    expect(p.changed).toEqual(["hour now 24", "rain now 0.6", "drums sitting out"]);
  });
});
