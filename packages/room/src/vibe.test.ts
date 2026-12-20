import { describe, expect, it, vi } from "vitest";
import { clearMyStickies, tidyBoard } from "./board/actions";
import { makeSticky, makeVibe, parseBoard, serializeBoard, tidyLayout } from "./board/model";
import { createBoardStore } from "./board/store";
import { canUndoRoom, createRoomHistory, UNDO_ROOM_MS, type RoomSnapshot } from "./history";
import { createVibeStore, engineVibe, lampsFor, steamFor } from "./vibe";
import { lampMark } from "./throw";
import {
  DEFAULT_STEAM,
  EMPTY_ROOM,
  cloudCover,
  effectiveSettings,
  isEmptyHand,
  lampToggled,
  mergeHand,
  reconcileHand,
  sanitizeHand,
  sanitizeLook,
  steamToggled,
  vibeContext,
} from "./vibeSettings";

vi.mock("./audio", () => ({ patchVibe: vi.fn() }));

describe("effective settings", () => {
  it("puts hand settings on top of the program's, per member of a group", () => {
    const program = effectiveSettings(EMPTY_ROOM, { bpm: 70, parts: { keys: true, bass: true }, beds: { rain: 0.4 } });
    const v = effectiveSettings(program, { bpm: 60, parts: { bass: false }, beds: { fireplace: 0.5 } });
    expect(v.bpm).toBe(60);
    expect(v.parts).toEqual({ keys: true, bass: false, drums: false, lead: false });
    expect(v.beds.rain).toBe(0.4);
    expect(v.beds.fireplace).toBe(0.5);
  });

  it("merges hand changes into earlier ones", () => {
    expect(mergeHand({ beds: { rain: 0.2 }, bpm: 60 }, { beds: { wind: 0.3 } })).toEqual({ beds: { rain: 0.2, wind: 0.3 }, bpm: 60 });
  });
});

describe("reconcileHand (new room vs patch)", () => {
  const hand = {
    bpm: 60,
    rain: 0.8,
    beds: { fireplace: 0.6, wind: 0.2 },
    parts: { lead: false },
    lamps: { desk: { bulb: "flame" as const, level: 0.5 } },
  };

  it("a new room clears every hand setting", () => {
    expect(reconcileHand(hand, { kind: "new-room" })).toEqual({});
  });

  it("a patch drops only the hand settings it names", () => {
    const out = reconcileHand(hand, { kind: "patch", names: ["rain", "beds.fireplace", "lamps.desk"] });
    expect(out).toEqual({ bpm: 60, beds: { wind: 0.2 }, parts: { lead: false } });
  });

  it("a bare group name drops the whole group; unknown names are ignored", () => {
    expect(reconcileHand(hand, { kind: "patch", names: ["beds", "nonsense", "parts.keys"] })).toEqual({
      bpm: 60,
      rain: 0.8,
      parts: { lead: false },
      lamps: hand.lamps,
    });
  });
});

describe("where the room is panned to (look)", () => {
  it("is kept beside the hand settings, never in them", () => {
    expect(sanitizeHand({ look: 0.3, bpm: 70 })).toEqual({ bpm: 70 });
    expect(isEmptyHand(sanitizeHand({ look: 0.3 }))).toBe(true);
  });

  it("is held to the Still, and anything else frames the room by itself", () => {
    expect(sanitizeLook(1.7)).toBe(1);
    expect(sanitizeLook(0.42)).toBe(0.42);
    expect(sanitizeLook("left")).toBeNull();
    expect(sanitizeLook(NaN)).toBeNull();
  });

  it("is kept by a patch and cleared by a new room", () => {
    const store = createVibeStore();
    store.getState().setLook(0.3);
    store.getState().applyChange({ kind: "patch", names: ["rain"] });
    expect(store.getState().look).toBe(0.3);
    store.getState().applyChange({ kind: "new-room" });
    expect(store.getState().look).toBeNull();
  });
});

describe("sanitizeHand", () => {
  it("keeps Colour apart from Busy-ness, clamped, and hands both to the band", () => {
    expect(sanitizeHand({ colour: 1.4, density: 0.2 })).toEqual({ colour: 1, density: 0.2 });
    const v = effectiveSettings(EMPTY_ROOM, { colour: 0.9 });
    expect(engineVibe(v)).toMatchObject({ colour: 0.9, density: EMPTY_ROOM.density });
    expect(EMPTY_ROOM.colour).toBe(0.4);
  });

  it("drops pinned Substitutions saved before pinning was retired", () => {
    const old = { bpm: 70, pins: { "autumn-leaves#5": [{ degree: 1, quality: "9" }] } };
    expect(sanitizeHand(old)).toEqual({ bpm: 70 });
    expect(engineVibe(effectiveSettings(EMPTY_ROOM, sanitizeHand(old)))).not.toHaveProperty("pins");
  });

  it("keeps valid values, clamps numbers and drops the rest", () => {
    expect(
      sanitizeHand({
        bpm: 500,
        rain: -1,
        leadVoice: "kazoo",
        parts: { keys: true, cowbell: true },
        beds: { rain: 2 },
        lamps: { desk: { bulb: "warm", level: 0.5 }, dim: { bulb: "warm" }, junk: 3 },
        x: 1,
      }),
    ).toEqual({ bpm: 100, rain: 0, parts: { keys: true }, beds: { rain: 1 }, lamps: { desk: { bulb: "warm", level: 0.5 } } });
  });

  it("keeps Focus as a style setting, clamped, defaulting towards focus, and hands it to the band", () => {
    expect(sanitizeHand({ focus: 4 })).toEqual({ focus: 1 });
    expect(EMPTY_ROOM.focus).toBe(0.7);
    expect(engineVibe({ ...EMPTY_ROOM, focus: 0.2 }).focus).toBe(0.2);
    expect(vibeContext(EMPTY_ROOM, {})).toContain("focus 70%");
  });

  it("keeps the band's style settings, clamped, and drops unknown keys sounds", () => {
    expect(
      sanitizeHand({
        swing: 2,
        laidBack: 0.4,
        intensity: -1,
        steady: true,
        leadTalk: 0.9,
        leadRoam: 0.1,
        room: 0.7,
        wobble: 3,
        keysTone: "rhodes",
        stay: true,
      }),
    ).toEqual({
      swing: 1,
      laidBack: 0.4,
      intensity: 0,
      steady: true,
      leadTalk: 0.9,
      leadRoam: 0.1,
      room: 0.7,
      wobble: 1,
      keysTone: "rhodes",
      stay: true,
    });
    expect(sanitizeHand({ keysTone: "harpsichord", steady: "yes" })).toEqual({});
  });

  it("keeps each allowed sound: the keys, the Leads and the bass", () => {
    for (const keysTone of ["piano", "osiris", "rhodes", "jrhodes", "pad"]) expect(sanitizeHand({ keysTone })).toEqual({ keysTone });
    for (const leadVoice of ["flute", "vibes", "harp"]) expect(sanitizeHand({ leadVoice })).toEqual({ leadVoice });
    for (const bassSound of ["synth", "electric", "sneakybass"]) expect(sanitizeHand({ bassSound })).toEqual({ bassSound });
    expect(sanitizeHand({ leadVoice: "trumpet", bassSound: "contrabass" })).toEqual({});
  });

  it("a saved room naming a retired sound gets the nearest one the band has", () => {
    expect(sanitizeHand({ keysTone: "felt", bassSound: "upright", leadVoice: "sax" })).toEqual({
      keysTone: "osiris",
      bassSound: "sneakybass",
      leadVoice: "flute",
    });
    expect(sanitizeHand({ leadVoice: "xylophone", bassSound: "pastabass" })).toEqual({ leadVoice: "vibes", bassSound: "electric" });
    // A streaming program's retired names map the same way.
    const store = createVibeStore();
    store.getState().setProgram({ keysTone: "felt", leadVoice: "xylophone" } as never);
    expect([store.getState().program.keysTone, store.getState().program.leadVoice]).toEqual(["osiris", "vibes"]);
  });

  it("an empty room plays piano, synth bass and a flute Lead, and the engine gets the bass sound", () => {
    expect([EMPTY_ROOM.keysTone, EMPTY_ROOM.bassSound, EMPTY_ROOM.leadVoice]).toEqual(["piano", "synth", "flute"]);
    expect(engineVibe({ ...EMPTY_ROOM, bassSound: "electric" }).bassSound).toBe("electric");
  });

  it("keeps the kit choice; an old hand-drawn drum grid is dropped", () => {
    const beat = {
      bars: 1,
      rows: [
        { voice: "kick", steps: [0, 8] },
        { voice: "snare", steps: [4, 12], ghosts: [15] },
      ],
    };
    expect(sanitizeHand({ beat, kit: "brushes", bpm: 80 })).toEqual({ kit: "brushes", bpm: 80 });
    expect(sanitizeHand({ kit: "cowbell" })).toEqual({});
    const store = createVibeStore();
    store.getState().setProgram({ beat, kit: "beat" } as never);
    expect(store.getState().program).not.toHaveProperty("beat");
    expect(store.getState().program.kit).toBe("beat");
    expect(engineVibe(effectiveSettings(EMPTY_ROOM, sanitizeHand({ beat })))).not.toHaveProperty("beat");
  });

  it("keeps Bounce (whole numbers 0–5) and the swing style, defaulting to Bounce 2 and 16th swing at 85 bpm", () => {
    expect(sanitizeHand({ bounce: 3 })).toEqual({ bounce: 3 });
    expect(sanitizeHand({ bounce: 9 })).toEqual({ bounce: 5 });
    expect(sanitizeHand({ bounce: -2 })).toEqual({ bounce: 0 });
    expect(sanitizeHand({ bounce: 2.6 })).toEqual({ bounce: 3 });
    expect(sanitizeHand({ bounce: "lots", swingStyle: "triplet" })).toEqual({});
    expect(sanitizeHand({ swingStyle: "8th" })).toEqual({ swingStyle: "8th" });
    expect([EMPTY_ROOM.bounce, EMPTY_ROOM.swingStyle, EMPTY_ROOM.bpm]).toEqual([2, "16th", 85]);
    expect(engineVibe({ ...EMPTY_ROOM, bounce: 4, swingStyle: "8th" })).toMatchObject({ bounce: 4, swingStyle: "8th" });
    expect(vibeContext(EMPTY_ROOM, {})).toContain("bounce 2 (ghost snares), 16th swing");
  });

  it("a hand-set Bounce or swing style wins, and a patch naming it drops the hand setting", () => {
    const v = effectiveSettings(EMPTY_ROOM, mergeHand({}, { bounce: 5, swingStyle: "8th" }));
    expect([v.bounce, v.swingStyle]).toEqual([5, "8th"]);
    expect(reconcileHand({ bounce: 5, swingStyle: "8th" }, { kind: "patch", names: ["bounce"] })).toEqual({ swingStyle: "8th" });
  });

  it("an empty room names no song, so resetting a room never asks the band for one", () => {
    expect(engineVibe(EMPTY_ROOM)).not.toHaveProperty("standard");
  });

  it("hands the engine its swing as an offbeat position (near-straight 0.54 … triplet 0.67)", () => {
    expect(engineVibe({ ...EMPTY_ROOM, swing: 0 }).swing).toBeCloseTo(0.54, 5);
    expect(engineVibe({ ...EMPTY_ROOM, swing: 1 }).swing).toBeCloseTo(0.67, 2);
  });

  it("treats junk as no hand settings", () => {
    expect(sanitizeHand(null)).toEqual({});
    expect(sanitizeHand("loud")).toEqual({});
  });

  it("drops a stored lamp with a Bulb it can't draw (only a streaming program keeps it, as warm)", () => {
    expect(sanitizeHand({ lamps: { bad: { bulb: "laser", level: 1 } } })).toEqual({});
    expect(sanitizeHand({ lamps: { lamp: { bulb: "wa", level: 0.8 } } }, { streaming: true })).toEqual({
      lamps: { lamp: { bulb: "warm", level: 0.8 } },
    });
  });

  it('reads older settings\' `kind` as the Bulb, and a "candle" as a flame, and writes them back as a Bulb', () => {
    expect(sanitizeHand({ lamps: { desk: { kind: "candle", level: 0.5 }, shelf: { kind: "cool", level: 0.3 } } })).toEqual({
      lamps: { desk: { bulb: "flame", level: 0.5 }, shelf: { bulb: "cool", level: 0.3 } },
    });
  });
});

describe("the Vibe store", () => {
  it("program statements and hand changes combine, hand on top", () => {
    const store = createVibeStore();
    store.getState().setProgram({ hour: 2, rain: 0.6, parts: { keys: true } });
    store.getState().setHand({ rain: 0.1 });
    const s = store.getState();
    const v = effectiveSettings(s.program, s.hand);
    expect([v.hour, v.rain, v.parts.keys]).toEqual([2, 0.1, true]);
  });

  it("resetting the program keeps hand settings; a new room clears them", () => {
    const store = createVibeStore();
    store.getState().setProgram({ bpm: 80 });
    store.getState().setHand({ warmth: 0.9 });
    store.getState().resetProgram();
    expect(store.getState().program).toEqual(EMPTY_ROOM);
    expect(store.getState().hand).toEqual({ warmth: 0.9 });
    store.getState().applyChange({ kind: "new-room" });
    expect(store.getState().hand).toEqual({});
  });

  it("removes a lamp when its statement goes away", () => {
    const store = createVibeStore();
    store.getState().setProgram({ lamps: { desk: { bulb: "warm", level: 0.8 } } });
    store.getState().removeProgramLamp("desk");
    expect(store.getState().program.lamps).toEqual({});
  });

  it("shows only lit lamps the Still marks, with their marks' Throws and the Bulb they're set to", () => {
    const v = effectiveSettings(EMPTY_ROOM, {
      lamps: { desk: { bulb: "flame", level: 0.7 }, shelf: { bulb: "warm", level: 0.8 }, off: { bulb: "warm", level: 0 } },
    });
    const desk = lampMark({ x: 0.7, y: 0.6, fixture: "desk" });
    expect(lampsFor(v, { desk, off: lampMark({ x: 0.1, y: 0.1 }) })).toEqual({ desk: { ...desk, bulb: "flame", level: 0.7 } });
  });

  it("ignores half-written values from the stream (a level not there yet, a half-typed name)", () => {
    const store = createVibeStore();
    store.getState().setProgram({ beds: { crackle: 0.35 }, bpm: 70 });
    store.getState().setProgram({ beds: { crackle: undefined as never, cra: 0.5 } as never, bpm: Number.NaN });
    const p = store.getState().program;
    expect(p.beds.crackle).toBe(0.35);
    expect("cra" in p.beds).toBe(false);
    expect(p.bpm).toBe(70);
    expect(Object.values(p.beds).every(Number.isFinite)).toBe(true);
  });

  it('lights a lamp whose Bulb is still half-written ("wa" mid-stream) as a warm one, then takes its Bulb', () => {
    const store = createVibeStore();
    store.getState().setProgram({ lamps: { lamp: { bulb: "wa" as never, level: 0.8 } } });
    expect(store.getState().program.lamps).toEqual({ lamp: { bulb: "warm", level: 0.8 } });
    const mark = lampMark({ x: 0.8, y: 0.6 });
    expect(lampsFor(store.getState().program, { lamp: mark })).toEqual({ lamp: { ...mark, bulb: "warm", level: 0.8 } });
    store.getState().setProgram({ lamps: { lamp: { bulb: "flame", level: 0.8 } } });
    expect(store.getState().program.lamps.lamp?.bulb).toBe("flame");
  });

  it("gives the engine the Standard's mood with it", () => {
    expect(engineVibe({ ...EMPTY_ROOM, standard: "blue-bossa" })).toMatchObject({ standard: "blue-bossa", mood: "minor" });
  });

  it("describes the room for the model, including what was set by hand", () => {
    const text = vibeContext(effectiveSettings(EMPTY_ROOM, { parts: { keys: true }, beds: { rain: 0.5 } }), { bpm: 60 });
    expect(text).toContain("playing: keys");
    expect(text).toContain("rain 50%");
    expect(text).toContain("set by hand");
  });
});

describe("hand settings saved on the request slip", () => {
  it("round-trips through the saved Board", () => {
    const board = createBoardStore([makeVibe("a cabin")]);
    board.getState().setVibeSettings({ bpm: 62, beds: { fireplace: 0.6 } });
    const loaded = parseBoard(serializeBoard(board.getState().stickies));
    expect(loaded?.find((s) => s.kind === "vibe")?.settings).toEqual({ bpm: 62, beds: { fireplace: 0.6 } });
  });

  it("clearing them removes the field, and study stickies never carry settings", () => {
    const board = createBoardStore([makeVibe("x")]);
    board.getState().setVibeSettings({ bpm: 62 });
    board.getState().setVibeSettings({});
    expect(board.getState().stickies[0]!.settings).toBeUndefined();
    const raw = JSON.stringify({ v: 1, stickies: [{ ...makeSticky({ id: "a" }), settings: { bpm: 70 } }] });
    expect(parseBoard(raw)?.find((s) => s.id === "a")?.settings).toBeUndefined();
  });
});

describe("Steam", () => {
  it("is a setting by the steaming prop's name, kept by sanitize, clamped, junk dropped", () => {
    expect(sanitizeHand({ steam: { teacup: 0.6, mug: 3, kettle: "lots", "": 0.5 } })).toEqual({ steam: { teacup: 0.6, mug: 1 } });
    expect(sanitizeHand({ steam: "on" })).toEqual({});
  });

  it("a Steam statement sets the program; a half-written one (no level yet) changes nothing", () => {
    const store = createVibeStore();
    store.getState().setProgram({ steam: { teacup: 0.7 } });
    store.getState().setProgram({ steam: { teacup: undefined as never } });
    expect(store.getState().program.steam).toEqual({ teacup: 0.7 });
  });

  it("a Steam statement that goes away (or was half-typed) leaves nothing behind", () => {
    const store = createVibeStore();
    store.getState().setProgram({ steam: { tea: 0.7 } });
    store.getState().removeProgramSteam("tea");
    store.getState().setProgram({ steam: { teacup: 0.7 } });
    expect(store.getState().program.steam).toEqual({ teacup: 0.7 });
  });

  it("your hand setting wins over the program's, and a patch that names it drops yours", () => {
    const program = effectiveSettings(EMPTY_ROOM, { steam: { teacup: 0.7 } });
    expect(effectiveSettings(program, { steam: { teacup: 0 } }).steam).toEqual({ teacup: 0 });
    expect(mergeHand({ steam: { teacup: 0.2 } }, { steam: { mug: 0.5 } })).toEqual({ steam: { teacup: 0.2, mug: 0.5 } });
    expect(reconcileHand({ steam: { teacup: 0 }, bpm: 60 }, { kind: "patch", names: ["steam.teacup"] })).toEqual({ bpm: 60 });
  });

  it("steams only props the room marks, and only when on", () => {
    const v = effectiveSettings(EMPTY_ROOM, { steam: { teacup: 0.7, mug: 0.5, ghost: 0.9 } });
    const props = { teacup: { x: 0.67, y: 0.69, kind: "steam" as const }, mug: { x: 0.4, y: 0.8, kind: "steam" as const } };
    expect(steamFor(effectiveSettings(v, { steam: { mug: 0 } }), props)).toEqual({ teacup: { x: 0.67, y: 0.69, level: 0.7 } });
    expect(steamFor(v, undefined)).toEqual({});
  });

  it("steams every cup the room marks by default, with no Steam statement", () => {
    const props = { teacup: { x: 0.67, y: 0.69, kind: "steam" as const }, mug: { x: 0.4, y: 0.8, kind: "steam" as const } };
    expect(steamFor(EMPTY_ROOM, props)).toEqual({
      teacup: { x: 0.67, y: 0.69, level: DEFAULT_STEAM },
      mug: { x: 0.4, y: 0.8, level: DEFAULT_STEAM },
    });
    expect(steamFor(EMPTY_ROOM, {})).toEqual({}); // a room with no cup never steams
  });

  it("a Steam statement changes the level or stops it, and the slip's hand setting wins over both", () => {
    const props = { mug: { x: 0.4, y: 0.8, kind: "steam" as const } };
    const store = createVibeStore();
    store.getState().setProgram({ steam: { mug: 0 } });
    expect(steamFor(store.getState().program, props)).toEqual({});
    store.getState().setProgram({ steam: { mug: 0.3 } });
    expect(steamFor(store.getState().program, props)).toEqual({ mug: { x: 0.4, y: 0.8, level: 0.3 } });
    store.getState().setProgram({ steam: { mug: 0 } });
    store.getState().setHand({ steam: { mug: 0.9 } });
    const s = store.getState();
    expect(steamFor(effectiveSettings(s.program, s.hand), props)).toEqual({ mug: { x: 0.4, y: 0.8, level: 0.9 } });
    store.getState().setHand({ steam: { mug: 0 } });
    store.getState().setProgram({ steam: { mug: 0.8 } });
    expect(steamFor(effectiveSettings(store.getState().program, store.getState().hand), props)).toEqual({});
  });

  it("tells the model a marked cup steams by default", () => {
    expect(vibeContext(EMPTY_ROOM, {}, ["mug"])).toContain("steam: mug");
    expect(vibeContext(effectiveSettings(EMPTY_ROOM, { steam: { mug: 0 } }), {}, ["mug"])).toContain("steam: none");
  });

  it("tells the model what's steaming", () => {
    expect(vibeContext(effectiveSettings(EMPTY_ROOM, { steam: { teacup: 0.7 } }), {})).toContain("steam: teacup");
  });
});

describe("Tidy and Clear", () => {
  const study = (id: string, x: number, y: number) => makeSticky({ id, x, y, rotation: 25 });

  it("gives each study sticky its own spot, nearly straight, and leaves the slip alone", () => {
    const list = [makeVibe("v"), study("a", 40, 40), study("b", 41, 41), study("c", 40, 42)];
    const layout = tidyLayout(list, 1600, 1000);
    expect(Object.keys(layout)).toEqual(["a", "b", "c"]);
    const spots = Object.values(layout).map((p) => `${p.x},${p.y}`);
    expect(new Set(spots).size).toBe(3);
    for (const p of Object.values(layout)) expect(Math.abs(p.rotation)).toBeLessThanOrEqual(1.2);
  });

  it("keeps clear of what `avoid` marks", () => {
    // Everything left of 50% is "glass".
    const avoid = (r: { x: number; w: number }) => Math.max(0, Math.min(r.x + r.w, 50) - r.x) * 10;
    const layout = tidyLayout([study("a", 10, 10), study("b", 12, 12)], 1600, 1000, avoid);
    for (const p of Object.values(layout)) expect(p.x).toBeGreaterThanOrEqual(50);
  });

  it("Tidy can be undone", () => {
    const board = createBoardStore([makeVibe("v"), study("a", 40, 40), study("b", 41, 41)]);
    tidyBoard(board, 1600, 1000);
    expect(board.getState().stickies.find((s) => s.id === "a")!.rotation).not.toBe(25);
    board.getState().notice!.undo!();
    expect(board.getState().stickies.find((s) => s.id === "a")).toMatchObject({ x: 40, y: 40, rotation: 25 });
  });

  it("Clear removes every study sticky with one Undo, and never the slip", () => {
    const board = createBoardStore([makeVibe("v"), study("a", 10, 10), study("b", 30, 30)]);
    expect(clearMyStickies(board)).toBe(2);
    expect(board.getState().stickies.map((s) => s.kind)).toEqual(["vibe"]);
    expect(board.getState().notice?.msg).toBe("2 stickies cleared.");
    board.getState().notice!.undo!();
    expect(board.getState().stickies.map((s) => s.id)).toEqual(["vibe", "a", "b"]);
  });

  it("Clear on an empty board just says so", () => {
    const board = createBoardStore([makeVibe("v")]);
    expect(clearMyStickies(board)).toBe(0);
    expect(board.getState().notice?.msg).toBe("There are no stickies to clear.");
  });
});

describe("Undo room change", () => {
  const snap = (title: string): RoomSnapshot => ({
    kind: "live",
    title,
    program: "root = Room()",
    generation: "g1",
    delivered: [],
    hand: { bpm: 60 },
    slipText: title,
    saved: null,
    leftAt: 0,
  });

  it("brings back the most recent room first", () => {
    const h = createRoomHistory();
    h.push(snap("a"));
    h.push(snap("b"));
    expect(h.take()?.title).toBe("b");
    expect(h.take()?.title).toBe("a");
    expect(h.take()).toBeNull();
  });

  it("keeps only the last few rooms", () => {
    const h = createRoomHistory(2);
    ["a", "b", "c"].forEach((t) => h.push(snap(t)));
    expect(h.size).toBe(2);
    expect(h.peek()?.title).toBe("c");
  });

  it("is offered only for a while after the new room is built", () => {
    expect(canUndoRoom(snap("a"), 1000, 1000 + UNDO_ROOM_MS)).toBe(true);
    expect(canUndoRoom(snap("a"), 1000, 1001 + UNDO_ROOM_MS)).toBe(false);
    expect(canUndoRoom(null, 1000, 1000)).toBe(false);
    expect(canUndoRoom(snap("a"), null, 1000)).toBe(false);
  });
});

describe("a click on a lamp or a cup", () => {
  it("turns a lamp the program never lit on, with the Bulb its mark gives, and off again", () => {
    const off = EMPTY_ROOM;
    expect(lampToggled(off, "desk", "flame")).toEqual({ lamps: { desk: { bulb: "flame", level: 0.8 } } });
    const lit = effectiveSettings(EMPTY_ROOM, { lamps: { desk: { bulb: "cool", level: 0.5 } } });
    expect(lampToggled(lit, "desk", "warm")).toEqual({ lamps: { desk: { bulb: "cool", level: 0 } } });
  });

  it("stops a cup steaming (cups steam by default), and starts it again at the usual level", () => {
    expect(steamToggled(EMPTY_ROOM, "mug")).toEqual({ steam: { mug: 0 } });
    const still = effectiveSettings(EMPTY_ROOM, { steam: { mug: 0 } });
    expect(steamToggled(still, "mug")).toEqual({ steam: { mug: DEFAULT_STEAM } });
  });
});

describe("Cloud", () => {
  const at = (cloud: number, rain = 0, snow = 0) => cloudCover({ cloud, rain, snow });

  it("a dry sky shows its own Cloud", () => {
    expect(at(0)).toBe(0);
    expect(at(0.4)).toBe(0.4);
    expect(at(1)).toBe(1);
  });

  it("rain or snow always brings cloud, more the harder it falls", () => {
    expect(at(0, 0.3)).toBeGreaterThanOrEqual(0.55);
    expect(at(0, 0.3)).toBeLessThan(at(0, 0.9));
    expect(at(0, 0, 0.7)).toBeGreaterThan(0.8);
    expect(at(0, 1)).toBe(1);
    // A heavier Cloud than the rain's own stays.
    expect(at(0.95, 0.3)).toBe(0.95);
  });

  it("a trace of rain (a value still easing in) doesn't cloud the sky", () => {
    expect(at(0, 0.01)).toBe(0);
  });

  it("is a hand setting like the other weather, clamped, and named in the model's context", () => {
    expect(sanitizeHand({ cloud: 1.7 })).toEqual({ cloud: 1 });
    expect(effectiveSettings({ ...EMPTY_ROOM, cloud: 0.2 }, { cloud: 0.8 }).cloud).toBe(0.8);
    expect(vibeContext({ ...EMPTY_ROOM, cloud: 0.5 }, {})).toMatch(/cloud 50%/);
  });

  it("a Clouds statement sets it, and going away clears it", () => {
    const store = createVibeStore();
    store.getState().setProgram({ cloud: 0.7 });
    expect(store.getState().program.cloud).toBe(0.7);
    store.getState().setProgram({ cloud: 0 });
    expect(store.getState().program.cloud).toBe(0);
  });
});
