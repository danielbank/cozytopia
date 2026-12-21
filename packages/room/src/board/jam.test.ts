import { describe, expect, it } from "vitest";
import { JAM_LAYOUT } from "@cozytopia/music/jam-keys";
import { JAM_DEFAULTS, jamKey, keysDrawn, onlyJam, stepJam } from "./jam";
import { makeSticky, makeVibe, parseBoard, sanitizeSticky, serializeBoard, stickyHeadline } from "./model";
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

describe("how a Jam sticky sounds, on its record", () => {
  const read = (raw: object) => sanitizeSticky({ id: "j", kind: "jam", ...raw });

  it("a bare Jam sticky sounds as the defaults", () => {
    expect(read({})?.jam).toEqual({ voice: "rhodes", pedal: false, wobble: false, octave: 0, level: 0.75 });
  });

  it("keeps the settings it carries", () => {
    const jam = { voice: "harp", pedal: true, wobble: true, octave: -1, level: 0.4 };
    expect(read({ jam })?.jam).toEqual(jam);
  });

  it("takes the default for anything missing or unreadable", () => {
    expect(read({ jam: { voice: "tuba", pedal: "yes", octave: 7, level: 3 } })?.jam).toEqual({
      voice: "rhodes",
      pedal: false,
      wobble: false,
      octave: 2,
      level: 1,
    });
    expect(read({ jam: { octave: 1.6, level: Number.NaN } })?.jam).toMatchObject({ octave: 2, level: 0.75 });
    expect(read({ jam: "loud" })?.jam).toEqual({ voice: "rhodes", pedal: false, wobble: false, octave: 0, level: 0.75 });
  });

  it("only a Jam sticky carries them", () => {
    expect(sanitizeSticky({ id: "n", kind: "study", jam: { voice: "harp" } })?.jam).toBeUndefined();
  });

  it("carries no text, whatever a record says", () => {
    expect(read({ text: "anything" })?.text).toBe("");
    const st = createBoardStore([makeVibe()]);
    st.getState().add({ kind: "jam", text: "anything" });
    expect(onlyJam(st.getState().stickies)?.text).toBe("");
  });

  it("travels through a save and reload", () => {
    const jam = { voice: "vibes", pedal: true, wobble: false, octave: 1, level: 0.5 } as const;
    const back = parseBoard(serializeBoard([makeVibe(), makeSticky({ id: "j", kind: "jam", jam })]));
    expect(onlyJam(back ?? [])?.jam).toEqual(jam);
  });
});

describe("one Jam sticky per Board, on every path", () => {
  const jamA = makeSticky({ id: "a", kind: "jam", jam: { voice: "harp", pedal: false, wobble: false, octave: 0, level: 0.75 } });
  const jamB = makeSticky({ id: "b", kind: "jam" });
  const note = makeSticky({ id: "n", text: "hi" });
  const jams = (list: readonly { kind: string; id: string }[]) => list.filter((s) => s.kind === "jam").map((s) => s.id);

  it("loading a Board keeps the first and drops the rest", () => {
    const back = parseBoard(serializeBoard([makeVibe(), jamA, note, jamB]))!;
    expect(jams(back)).toEqual(["a"]);
    expect(back.map((s) => s.id)).toEqual(["vibe", "a", "n"]);
  });

  it("hydrating the store keeps the first", () => {
    const st = createBoardStore([makeVibe()]);
    st.getState().hydrate([makeVibe(), jamA, jamB]);
    expect(jams(st.getState().stickies)).toEqual(["a"]);
    expect(jams(createBoardStore([makeVibe(), jamB, jamA]).getState().stickies)).toEqual(["b"]);
  });

  it("a Room link's Jam sticky is skipped when the Board has one, settings untouched", () => {
    const st = createBoardStore([makeVibe(), jamA]);
    st.getState().arrive([{ ...jamB, jam: { voice: "piano", pedal: true, wobble: true, octave: 2, level: 0.1 } }, note]);
    const after = st.getState().stickies;
    expect(jams(after)).toEqual(["a"]);
    expect(onlyJam(after)?.jam?.voice).toBe("harp");
    expect(after.some((s) => s.text === "hi")).toBe(true);
  });

  it("a Room link's Jam sticky lands from a friend when the Board has none, and only one of two", () => {
    const st = createBoardStore([makeVibe()]);
    st.getState().arrive([jamB, { ...jamA, id: "a2" }]);
    const landed = st.getState().stickies.filter((s) => s.kind === "jam");
    expect(landed).toHaveLength(1);
    expect(landed[0]).toMatchObject({ id: "b", fromLink: true });
  });

  it("a direct write to the store can't add a second", () => {
    const st = createBoardStore([makeVibe(), jamA]);
    st.setState({ stickies: [...st.getState().stickies, jamB] });
    expect(jams(st.getState().stickies)).toEqual(["a"]);
  });

  it("undoing a Jam's delete is refused when a new Jam is there, and says why", () => {
    const st = createBoardStore([makeVibe(), jamA]);
    st.getState().remove("a");
    const undo = st.getState().notice!.undo!;
    st.getState().add({ kind: "jam" });
    undo();
    expect(jams(st.getState().stickies)).toHaveLength(1);
    expect(jams(st.getState().stickies)).not.toContain("a");
    expect(st.getState().notice?.msg).toMatch(/already has a Jam/);
  });

  it("undoing a removal of several brings back the rest, not a second Jam", () => {
    const st = createBoardStore([makeVibe(), jamA, note]);
    st.getState().removeMany(["a", "n"]);
    const undo = st.getState().notice!.undo!;
    st.getState().add({ kind: "jam" });
    undo();
    const after = st.getState().stickies;
    expect(jams(after)).toHaveLength(1);
    expect(after.some((s) => s.id === "n")).toBe(true);
  });
});

describe("a Jam sticky's headline", () => {
  it("is its label", () => {
    expect(stickyHeadline(sanitizeSticky(makeSticky({ id: "j", kind: "jam", text: "anything" }))!)).toBe("jam");
  });
});
