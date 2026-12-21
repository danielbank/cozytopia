import { describe, expect, it } from "vitest";
import { JAM_LAYOUT } from "@cozytopia/music/jam-keys";
import { JAM_DEFAULTS, jamKey, keysDrawn, onlyJam, stepJam } from "./jam";
import { makeSticky, makeVibe, parseBoard, serializeBoard } from "./model";
import { createBoardStore } from "./store";

const press = (code: string, more: Partial<Parameters<typeof jamKey>[0]> = {}) =>
  jamKey({ code, shiftKey: false, repeat: false, isComposing: false, keyCode: 0, metaKey: false, ctrlKey: false, altKey: false, ...more });

describe("jamKey: what a key press does while the Jam listens", () => {
  it("maps note keys by their physical place, so any keyboard layout plays the same notes", () => {
    expect(press("KeyA")).toEqual({ note: "a", shift: false });
    expect(press("KeyQ")).toEqual({ note: "q", shift: false });
    expect(press("Semicolon")).toEqual({ note: ";", shift: false });
    expect(press("Quote")).toEqual({ note: "'", shift: false });
    expect(press("KeyW", { shiftKey: true })).toEqual({ note: "w", shift: true });
  });

  it("covers every key in the shared layout", () => {
    const keys = [...JAM_LAYOUT.white, ...JAM_LAYOUT.black].map(([k]) => k);
    const codes = ["KeyQ", "KeyA", "KeyS", "KeyD", "KeyF", "KeyG", "KeyH", "KeyJ", "KeyK", "KeyL", "Semicolon", "Quote"];
    codes.push("KeyW", "KeyE", "KeyT", "KeyY", "KeyU", "KeyO", "KeyP");
    expect(codes.map((c) => (press(c) as { note: string }).note).sort()).toEqual([...keys].sort());
  });

  it("maps the controls", () => {
    expect(press("KeyZ")).toEqual({ control: "voice" });
    expect(press("Space")).toEqual({ control: "pedal" });
    expect(press("KeyX")).toEqual({ control: "wobble" });
    expect(press("KeyN")).toEqual({ control: "octave-down" });
    expect(press("KeyM")).toEqual({ control: "octave-up" });
    expect(press("Comma")).toEqual({ control: "quieter" });
    expect(press("Period")).toEqual({ control: "louder" });
  });

  it("takes a repeated Jam key without acting on it", () => {
    expect(press("KeyA", { repeat: true })).toEqual({ held: true });
    expect(press("Space", { repeat: true })).toEqual({ held: true });
  });

  it("leaves other keys, shortcuts and composing to the page", () => {
    expect(press("KeyC")).toBeNull();
    expect(press("Escape")).toBeNull();
    expect(press("Tab")).toBeNull();
    expect(press("KeyA", { metaKey: true })).toBeNull();
    expect(press("KeyA", { ctrlKey: true })).toBeNull();
    expect(press("KeyA", { altKey: true })).toBeNull();
    expect(press("KeyA", { isComposing: true })).toBeNull();
    expect(press("KeyA", { keyCode: 229 })).toBeNull();
  });
});

describe("keysDrawn: never a white key under 24 px", () => {
  it("draws every key when there's room", () => {
    const { white, black } = keysDrawn(400);
    expect(white).toHaveLength(12);
    expect(black).toHaveLength(7);
  });

  it("drops the top keys on a narrow sticky", () => {
    expect(keysDrawn(240).white).toEqual(JAM_LAYOUT.white.slice(0, 9));
    expect(keysDrawn(160).white.length).toBe(6);
  });

  it("only draws a black key whose white keys on both sides are drawn", () => {
    const { white, black } = keysDrawn(160);
    for (const [, , left] of black) expect(left).toBeLessThan(white.length - 1);
  });

  it("keeps at least three white keys", () => {
    expect(keysDrawn(10).white).toHaveLength(3);
  });
});

describe("stepJam: the controls", () => {
  it("cycles the voice through the four Instruments", () => {
    let s = JAM_DEFAULTS;
    const seen = [s.voice];
    for (let i = 0; i < 4; i++) seen.push((s = stepJam(s, "voice")).voice);
    expect(seen).toEqual(["rhodes", "piano", "vibes", "harp", "rhodes"]);
  });

  it("toggles pedal and wobble", () => {
    expect(stepJam(JAM_DEFAULTS, "pedal").pedal).toBe(true);
    expect(stepJam(stepJam(JAM_DEFAULTS, "pedal"), "pedal").pedal).toBe(false);
    expect(stepJam(JAM_DEFAULTS, "wobble").wobble).toBe(true);
  });

  it("keeps the octave within two either way", () => {
    let s = JAM_DEFAULTS;
    for (let i = 0; i < 5; i++) s = stepJam(s, "octave-up");
    expect(s.octave).toBe(2);
    for (let i = 0; i < 9; i++) s = stepJam(s, "octave-down");
    expect(s.octave).toBe(-2);
  });

  it("steps the level by a tenth, within 0 and 1, without float drift", () => {
    expect(stepJam(JAM_DEFAULTS, "louder").level).toBe(0.85);
    expect(stepJam(JAM_DEFAULTS, "quieter").level).toBe(0.65);
    let s = JAM_DEFAULTS;
    for (let i = 0; i < 12; i++) s = stepJam(s, "louder");
    expect(s.level).toBe(1);
    for (let i = 0; i < 12; i++) s = stepJam(s, "quieter");
    expect(s.level).toBe(0);
  });
});

describe("a Jam sticky on the Board", () => {
  it("is kept as a Jam sticky through the store and a reload", () => {
    const st = createBoardStore([makeVibe()]);
    const r = st.getState().add({ kind: "jam", x: 10, y: 10 });
    expect(r.ok).toBe(true);
    expect(st.getState().stickies.find((s) => s.kind === "jam")).toBeDefined();
    const reloaded = parseBoard(serializeBoard([makeSticky({ id: "j", kind: "jam" })]));
    expect(reloaded?.find((s) => s.id === "j")?.kind).toBe("jam");
  });

  it("onlyJam finds the one already there", () => {
    const jam = makeSticky({ id: "j", kind: "jam" });
    expect(onlyJam([makeVibe(), makeSticky({ id: "n" })])).toBeUndefined();
    expect(onlyJam([makeVibe(), jam])?.id).toBe("j");
  });
});
