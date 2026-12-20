import { describe, expect, it } from "vitest";
import { holdPatchedHour, isNewRoom, mergePatch, patchNames, roomTitle } from "./patch";
import { localHour } from "./clock";

const BASE = [
  'root = Room("Rainy Tokyo", scene, track, board)',
  'scene = Scene("kyiv-study-alcove", 2, [lamp, rain])',
  'lamp = Lamp("desk", "warm", 0.8)',
  "rain = Rain(0.65, 0.25)",
  'track = Track("autumn-leaves", 70, [keys], [])',
  'keys = Player("keys")',
  "board = Board([plan])",
  'plan = Sticky("## Tonight", "mint")',
].join("\n");

describe("mergePatch", () => {
  it("merges a finished patch: new statements join, replaced ones change in place", () => {
    const patch = ['scene = Scene("kyiv-study-alcove", 2, [lamp, rain, snow])', "snow = Snow(0.6)"].join("\n");
    const out = mergePatch(BASE, patch, false);
    expect(out).toContain('scene = Scene("kyiv-study-alcove", 2, [lamp, rain, snow])');
    expect(out).toContain("snow = Snow(0.6)");
    expect(out).toContain('plan = Sticky("## Tonight", "mint")');
    expect(out).toContain('track = Track("autumn-leaves", 70, [keys], [])');
  });

  it("while streaming, leaves out the statement still being written", () => {
    const partial = ['scene = Scene("kyiv-study-alcove", 2, [lamp, rain, snow])', "snow = Snow(0.6)", 'root = Room("Rainy Tok'].join("\n");
    const out = mergePatch(BASE, partial, true);
    expect(out).toContain("snow = Snow(0.6)");
    // The half-written root never replaces the working one.
    expect(out).toContain('root = Room("Rainy Tokyo", scene, track, board)');
    expect(out).not.toContain('"Rainy Tok"');
  });

  it("while streaming with only a partial first statement, the room is unchanged", () => {
    expect(mergePatch(BASE, 'scene = Scene("placeholder-st', true)).toBe(mergePatch(BASE, "", false));
  });
});

describe("isNewRoom", () => {
  it("is a new room when the patch's Scene names a different still", () => {
    expect(isNewRoom(BASE, 'scene = Scene("jiuzhaigou-tatami-parlor", 8, [snow])\nsnow = Snow(0.5)')).toBe(true);
  });

  it("is not a new room when the Scene keeps its still (only overlays or hour change)", () => {
    expect(isNewRoom(BASE, 'scene = Scene("kyiv-study-alcove", 2, [lamp, rain, snow])\nsnow = Snow(0.6)')).toBe(false);
  });

  it("is not a new room when the patch doesn't touch the Scene", () => {
    expect(isNewRoom(BASE, 'tip = Sticky("Drink water", "sky")')).toBe(false);
  });

  it("is a new room when there's no base yet", () => {
    expect(isNewRoom("", BASE)).toBe(true);
  });

  it("can't tell yet while the Scene statement is half-written", () => {
    expect(isNewRoom(BASE, 'scene = Scene("_test-tea')).toBe(false);
  });
});

describe("patchNames: the settings a patch changes", () => {
  it("make it snow: only snow (your tempo, lamp and the rest stay yours)", () => {
    const patch = 'scene = Scene("kyiv-study-alcove", 2, [lamp, rain, snow])\nsnow = Snow(0.6)';
    expect(patchNames(BASE, patch)).toEqual(["snow"]);
  });

  it("a slower tempo names bpm, not the song", () => {
    expect(patchNames(BASE, 'track = Track("autumn-leaves", 60, [keys], [])')).toEqual(["bpm"]);
  });

  it("stopping the rain names rain and wind", () => {
    expect(patchNames(BASE, 'scene = Scene("kyiv-study-alcove", 2, [lamp])')).toEqual(["rain", "wind"]);
  });

  it("a flute joining names that player and the lead voice", () => {
    const patch = 'track = Track("autumn-leaves", 70, [keys, lead], [])\nlead = Player("lead", "flute")';
    expect(patchNames(BASE, patch).sort()).toEqual(["leadVoice", "parts.lead"]);
  });

  it("a lamp and a bed name only themselves", () => {
    expect(patchNames(BASE, 'lamp = Lamp("desk", "candle", 0.5)')).toEqual(["lamps.desk"]);
    expect(patchNames(BASE, 'track = Track("autumn-leaves", 70, [keys], [fire])\nfire = Bed("fireplace", 0.5)')).toEqual([
      "beds.fireplace",
    ]);
  });

  it("the band's style statements name only their own settings", () => {
    const withBand = (band: string, stmt: string) => `track = Track("autumn-leaves", 70, [keys], [], [${band}])\n${stmt}`;
    expect(patchNames(BASE, withBand("feel", "feel = Feel(0.2, 0.8)")).sort()).toEqual(["laidBack", "swing"]);
    expect(patchNames(BASE, withBand("feel", "feel = Feel(0.2)"))).toEqual(["swing"]);
    expect(patchNames(BASE, withBand("energy", "energy = Intensity(0.9, true)")).sort()).toEqual(["intensity", "steady"]);
    expect(patchNames(BASE, withBand("sound", "sound = RoomSound(0.1, 0.6)")).sort()).toEqual(["room", "wobble"]);
    expect(patchNames(BASE, withBand("calm", "calm = Focus(0.95)"))).toEqual(["focus"]);
  });

  it("a keys sound names keysTone; a lead's style names its talk and roam", () => {
    expect(patchNames(BASE, 'keys = Player("keys", "rhodes")').sort()).toEqual(["keysTone", "parts.keys"]);
    const lead = 'track = Track("autumn-leaves", 70, [keys, lead], [])\nlead = Player("lead", "flute", 0.9, 0.2)';
    expect(patchNames(BASE, lead).sort()).toEqual(["leadRoam", "leadTalk", "leadVoice", "parts.lead"]);
  });

  it("a bass sound names bassSound", () => {
    expect(patchNames(BASE, 'bass = Player("bass", "electric")').sort()).toEqual(["bassSound", "parts.bass"]);
  });

  it("a drums kit names the kit; Feel names its Bounce and swing style when it gives them", () => {
    expect(patchNames(BASE, 'drums = Player("drums", "brushes")').sort()).toEqual(["kit", "parts.drums"]);
    expect(patchNames(BASE, "feel = Feel(0.6)")).toEqual(["swing"]);
    expect(patchNames(BASE, 'feel = Feel(0.6, 0.2, 4, "8th")').sort()).toEqual(["bounce", "laidBack", "swing", "swingStyle"]);
  });

  it("an old room's retired Beat names only its kit; its Hit rows name nothing", () => {
    const withBeat =
      'track = Track("autumn-leaves", 70, [keys], [], [beat])\nbeat = Beat(2, [kick, snare])\nkick = Hit("kick", [0, 10])\nsnare = Hit("snare", [4, 12])';
    expect(patchNames(BASE, withBeat)).toEqual([]);
    expect(patchNames(BASE, 'beat = Beat(2, [kick, snare], "brushes")')).toEqual(["kit"]);
    const base = BASE.replace('track = Track("autumn-leaves", 70, [keys], [])', withBeat);
    expect(patchNames(base, 'snare = Hit("snare", [4, 12], [15])')).toEqual([]);
  });

  it("dropping a style statement from the Track names what it set", () => {
    const base = BASE.replace(
      'track = Track("autumn-leaves", 70, [keys], [])',
      'track = Track("autumn-leaves", 70, [keys], [], [energy])\nenergy = Intensity(0.8)',
    );
    expect(patchNames(base, 'track = Track("autumn-leaves", 70, [keys], [], [])')).toEqual(["intensity"]);
  });

  it("steam names its cup", () => {
    expect(patchNames(BASE, 'tea = Steam("teacup", 0.8)')).toEqual(["steam.teacup"]);
  });

  it("an unchanged statement or a sticky names nothing", () => {
    expect(patchNames(BASE, 'rain = Rain(0.65, 0.25)\ntip = Sticky("Drink water", "sky")')).toEqual([]);
  });
});

describe("patchNames and the live clock", () => {
  it("giving the Scene a time zone names the hour (the live clock takes over from a hand-set hour)", () => {
    expect(patchNames(BASE, 'scene = Scene("kyiv-study-alcove", 2, [lamp, rain], "Asia/Tokyo")')).toEqual(["hour"]);
  });
});

describe("holdPatchedHour: a time you ask for sticks", () => {
  // 14:00 UTC is 23:00 in Tokyo.
  const NOW = new Date("2026-12-13T14:00:00Z");
  const LIVE = 'scene = Scene("kyiv-study-alcove", 23, [lamp, rain], "Asia/Tokyo")';

  it("a Patch that moves the hour away from the place's time drops the time zone, so the clock can't pull it back", () => {
    expect(holdPatchedHour(LIVE, 'scene = Scene("kyiv-study-alcove", 6, [lamp, rain], "Asia/Tokyo")', NOW)).toBe(
      'scene = Scene("kyiv-study-alcove", 6, [lamp, rain])',
    );
  });

  it("a Scene rewritten for its weather that restates about the current time stays live", () => {
    const patch = 'scene = Scene("kyiv-study-alcove", 23.5, [lamp], "Asia/Tokyo")';
    expect(holdPatchedHour(LIVE, patch, NOW)).toBe(patch);
  });

  it("leaves an unchanged hour, a new place, and everything that isn't the Scene alone", () => {
    const same = 'scene = Scene("kyiv-study-alcove", 23, [lamp], "Asia/Tokyo")';
    const newPlace = 'scene = Scene("paris-room-611", 6, [lamp], "Europe/Paris")';
    expect(holdPatchedHour(LIVE, same, NOW)).toBe(same);
    expect(holdPatchedHour(LIVE, newPlace, NOW)).toBe(newPlace);
    expect(holdPatchedHour(LIVE, "rain = Rain(0.2, 0.1)", NOW)).toBe("rain = Rain(0.2, 0.1)");
  });

  it("merging such a Patch keeps the new hour", () => {
    // Half a day from Tokyo's time right now, whenever the test runs.
    const half = Math.round(((localHour("Asia/Tokyo") ?? 0) + 12) % 24);
    const asked = half === 23 ? 22 : half; // never the base's own 23
    const merged = mergePatch(LIVE, `scene = Scene("kyiv-study-alcove", ${asked}, [lamp, rain], "Asia/Tokyo")`, false);
    expect(merged).toContain(`Scene("kyiv-study-alcove", ${asked}, [lamp, rain])`);
    expect(merged).not.toContain("Asia/Tokyo");
  });
});

describe("roomTitle", () => {
  it("is the room's own title, not the request that patched it", () => {
    expect(roomTitle(mergePatch(BASE, "snow = Snow(0.6)", false))).toBe("Rainy Tokyo");
    expect(roomTitle('root = Room("Say \\"hi\\"", scene, track, board)')).toBe('Say \\"hi\\"');
    expect(roomTitle("")).toBeNull();
  });
});
