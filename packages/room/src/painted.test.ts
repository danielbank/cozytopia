import { describe, expect, it } from "vitest";
import type { StillRecord } from "./still";
import { isNewRoom, mergePatch, patchNames, placeUndecided } from "./patch";
import { paintedAsset, paintedContext, paintedIn, placeholderOf, replaceStill, sceneReady, sceneTimezone, withStillIds } from "./painted";
import { paintStage } from "./painting";
import { validateRoom } from "./validate";
import { readableProgram } from "./share/snapshot";

const ID = "yCBtC_iYmIblM55NBbRYlA";
const WORDS = "a treehouse room in a big oak, a desk with a lamp and a mug of cocoa";

const PAINTED = [
  'root = Room("Treehouse", scene, track, board, radio)',
  'scene = Scene(still, 21, [lamp, rain], "local")',
  `still = Painted("${WORDS}", "kyiv-study-alcove")`,
  'lamp = Lamp("lamp", "warm", 0.8)',
  "rain = Rain(0.6)",
  'track = Track("autumn-leaves", 70, [keys], [])',
  'keys = Player("keys")',
  "board = Board([])",
  "radio = Radio([a, b])",
  'a = Suggest("more rain", @ToAssistant("More rain"))',
  'b = Suggest("dawn", @ToAssistant("Make it dawn"))',
].join("\n");

const BUNDLED = PAINTED.replace(
  'scene = Scene(still, 21, [lamp, rain], "local")',
  'scene = Scene("kyiv-study-alcove", 21, [lamp, rain])',
).replace(/^still = .*\n/m, "");

describe("the Painted statement in a program", () => {
  it("reads the Still a painted room's Scene refers to", () => {
    expect(paintedIn(PAINTED)).toEqual({ name: "still", words: WORDS, fallback: "kyiv-study-alcove", id: null });
    expect(paintedIn(BUNDLED)).toBeNull();
  });

  it("reads an id only when it's a Still id", () => {
    expect(paintedIn(PAINTED.replace('"kyiv-study-alcove")', `"kyiv-study-alcove", "${ID}")`))?.id).toBe(ID);
    expect(paintedIn(PAINTED.replace('"kyiv-study-alcove")', '"kyiv-study-alcove", "../../etc")'))?.id).toBeNull();
  });

  it("shows the bundled Still first: the Scene's own, or the painted room's fallback", () => {
    expect(placeholderOf(PAINTED)).toBe("kyiv-study-alcove");
    expect(placeholderOf(BUNDLED)).toBe("kyiv-study-alcove");
  });

  it("swaps a streaming room in once the Scene and its Still are both written", () => {
    const upTo = (line: string) => PAINTED.slice(0, PAINTED.indexOf(line) + line.length);
    expect(sceneReady(upTo('scene = Scene(still, 21, [lamp, rain], "local")') + "\n")).toBe(false);
    expect(sceneReady(upTo("still = Painted("))).toBe(false);
    expect(sceneReady(upTo('"kyiv-study-alcove")') + "\n")).toBe(true);
    expect(sceneReady(BUNDLED.slice(0, BUNDLED.indexOf("lamp = ")))).toBe(true);
  });

  it("reads the Scene's time zone", () => {
    expect(sceneTimezone(PAINTED)).toBe("local");
    expect(sceneTimezone(BUNDLED)).toBeNull();
  });
});

describe("writing ids back", () => {
  it("gives a Painted statement the id its words were painted under", () => {
    const out = withStillIds(PAINTED, { [WORDS]: ID });
    expect(paintedIn(out)?.id).toBe(ID);
    expect(out.split("\n").length).toBe(PAINTED.split("\n").length);
    expect(withStillIds(PAINTED, { "other words": ID })).toBe(PAINTED);
  });

  it("never replaces an id already there", () => {
    const other = "AAAAAAAAAAAAAAAAAAAAAA";
    const withId = withStillIds(PAINTED, { [WORDS]: ID });
    expect(paintedIn(withStillIds(withId, { [WORDS]: other }))?.id).toBe(ID);
  });

  it("keeps the id when a Patch re-declares the Still with the same words and no id", () => {
    const base = withStillIds(PAINTED, { [WORDS]: ID });
    const merged = mergePatch(base, `still = Painted("${WORDS}", "kyiv-study-alcove")\nsnow = Snow(0.5)`, false);
    expect(paintedIn(withStillIds(merged, { [WORDS]: ID }))?.id).toBe(ID);
  });

  it("puts a previous Still back after a failed look change", () => {
    const cat = `${WORDS}, a sleeping cat`;
    const changed = PAINTED.replace(`"${WORDS}"`, JSON.stringify(cat));
    const back = replaceStill(changed, cat, { words: WORDS, fallback: "kyiv-study-alcove", id: ID });
    expect(paintedIn(back)).toEqual({ name: "still", words: WORDS, fallback: "kyiv-study-alcove", id: ID });
  });
});

describe("an id belongs to its Scene words", () => {
  const base = withStillIds(PAINTED, { [WORDS]: ID });

  it("a look change that copies the old id drops it, so the new words paint", () => {
    const merged = mergePatch(base, `still = Painted("${WORDS}, a cat", "kyiv-study-alcove", "${ID}")`, false);
    expect(paintedIn(merged)).toMatchObject({ words: `${WORDS}, a cat`, id: null });
  });

  it("the same words keep their id", () => {
    const merged = mergePatch(base, `still = Painted("${WORDS}", "kyiv-study-alcove", "${ID}")\nsnow = Snow(0.5)`, false);
    expect(paintedIn(merged)?.id).toBe(ID);
  });
});

describe("the room language accepts both Stills", () => {
  it("is a valid Room with a Painted Still, and with a bundled id (old programs)", () => {
    expect(validateRoom(PAINTED).problems).toEqual([]);
    expect(validateRoom(withStillIds(PAINTED, { [WORDS]: ID })).problems).toEqual([]);
    expect(validateRoom(BUNDLED).problems).toEqual([]);
  });

  it("opens from a link either way", () => {
    expect(readableProgram(PAINTED)).toBe(true);
    expect(readableProgram(BUNDLED)).toBe(true);
  });
});

describe("isNewRoom with painted rooms", () => {
  const base = withStillIds(PAINTED, { [WORDS]: ID });

  it("a look change (only the Still re-declared) keeps the room", () => {
    expect(isNewRoom(base, `still = Painted("${WORDS}, a cat", "kyiv-study-alcove")`)).toBe(false);
    expect(patchNames(base, `still = Painted("${WORDS}, a cat", "kyiv-study-alcove")`)).toEqual([]);
  });

  it("weather, hour and lamps keep the room", () => {
    expect(isNewRoom(base, 'scene = Scene(still, 6, [lamp, snow], "local")\nsnow = Snow(0.5)')).toBe(false);
  });

  it("a whole-room answer is a new place once it paints its own Still", () => {
    const whole = 'root = Room("Lighthouse", scene, track, board, radio)\nscene = Scene(still, 20, [lamp])';
    expect(isNewRoom(base, whole)).toBe(false);
    expect(isNewRoom(base, `${whole}\nstill = Painted("a lighthouse room", "kyiv-study-alcove")`)).toBe(true);
  });

  it("while it streams, a whole-room answer holds its merge until the statement after its Scene decides", () => {
    const head = 'root = Room("Lighthouse", scene, track, board, radio)\nscene = Scene(still, 20, [lamp])\n';
    // Root and Scene complete, the next one not yet: it could be either.
    expect(placeUndecided(base, `${head}still = Pain`)).toBe(true);
    expect(placeUndecided(base, `${head}still = Painted("a lighthouse room", "kyiv-study-alcove")\n`)).toBe(false);
    // Something else came after the Scene: a Patch that never paints.
    expect(placeUndecided(base, `${head}lamp = Lamp("lamp", "warm", 0.4)\nstars = Clouds(0.2)`)).toBe(false);
    // No root re-declared, or a bundled base: nothing to wait for.
    expect(placeUndecided(base, 'scene = Scene(still, 6, [lamp, snow], "local")\nsnow = ')).toBe(false);
    expect(placeUndecided(BUNDLED, `${head}still = Pain`)).toBe(false);
  });

  it("a whole room that never paints is a Patch, so the room keeps its Still", () => {
    const patch =
      'root = Room("Gatsby\'s Office at 3am", scene, track, board, radio)\nscene = Scene(still, 3, [lamp, stars])\nlamp = Lamp("lamp", "warm", 0.4)\nstars = Clouds(0.2)';
    expect(isNewRoom(base, patch)).toBe(false);
    const merged = mergePatch(base, patch, false);
    expect(merged).toMatch(/^still = Painted\(/m);
    expect(validateRoom(merged).ok).toBe(true);
  });

  it("a sticky added with the title re-declared is a Patch too, keeping the Scene and the band", () => {
    const patch =
      'root = Room("Gatsby\'s Study, 3am", scene, track, board, radio)\nboard = Board([ledger])\nledger = Sticky("## Ledger\\n| Item | Qty |\\n| :--- | :--- |\\n| Champagne | 100 |", "blush")';
    expect(isNewRoom(base, patch)).toBe(false);
    const merged = mergePatch(base, patch, false);
    expect(merged).toMatch(/^still = Painted\(/m);
    expect(merged).toMatch(/^scene = Scene\(/m);
    expect(merged).toMatch(/^track = Track\(/m);
    expect(validateRoom(merged).ok).toBe(true);
  });

  it("a whole room that paints is a new place over a bundled room too, but a bundled room's look change isn't", () => {
    expect(
      isNewRoom(
        BUNDLED,
        'root = Room("Lighthouse", scene, track)\nscene = Scene(still, 20, [lamp])\nstill = Painted("a lighthouse room", "kyiv-study-alcove")',
      ),
    ).toBe(true);
    expect(
      isNewRoom(BUNDLED, 'scene = Scene(still, 21, [lamp, rain])\nstill = Painted("the alcove with a cat", "kyiv-study-alcove")'),
    ).toBe(false);
  });

  it("a painted room going to a listed room is a new place", () => {
    expect(isNewRoom(base, 'scene = Scene("jiuzhaigou-tatami-parlor", 8, [snow])')).toBe(true);
  });
});

const RECORD: StillRecord = {
  v: 1,
  image: "https://example.public.blob.vercel-storage.com/stills/x/still.webp",
  size: [2560, 1440],
  stars: 0.3,
  marking: {
    windows: [
      {
        poly: [
          [0.1, 0.1],
          [0.3, 0.1],
          [0.3, 0.5],
          [0.1, 0.5],
        ],
      },
      {
        poly: [
          [0.6, 0.1],
          [0.8, 0.1],
          [0.8, 0.5],
          [0.6, 0.5],
        ],
        open: true,
      },
    ],
    paintedSky: { look: "cloudy", cloud: 0.8 },
    sky: [
      [
        [0.1, 0.1],
        [0.3, 0.1],
        [0.3, 0.3],
        [0.1, 0.3],
      ],
    ],
    lamps: [
      {
        name: "brass desk lamp",
        fixture: "desk",
        emitter: [0.4, 0.55],
        aim: [0.42, 0.7],
        shade: [
          [0.38, 0.5],
          [0.42, 0.5],
          [0.43, 0.56],
          [0.37, 0.56],
        ],
      },
      { name: "paper lantern", fixture: "pendant", emitter: [0.7, 0.2] },
    ],
    cup: [0.45, 0.72],
    front: [
      [
        [0.15, 0.4],
        [0.2, 0.4],
        [0.2, 0.5],
        [0.15, 0.5],
      ],
    ],
  },
};

describe("a stored record as the Room canvas's Still", () => {
  const a = paintedAsset(RECORD);

  it("names its Lamps lamp, lamp2… and its cup cup, as the Room model writes them", () => {
    expect(Object.keys(a.lamps)).toEqual(["lamp", "lamp2"]);
    expect(a.lamps.lamp!.fixture).toBe("desk");
    expect(a.lamps.lamp!.throws[0]!.toward).toEqual([0.42, 0.7]);
    expect(a.lamps.lamp2!.fixture).toBe("pendant");
    expect(a.props).toEqual({ cup: { x: 0.45, y: 0.72, kind: "steam" } });
  });

  it("keeps the front outlines and lampshades dry, and beads rain only on glass", () => {
    expect(a.dry).toHaveLength(2);
    expect(a.windows).toHaveLength(2);
    expect(a.glass).toHaveLength(1);
  });

  it("reads its sky and stars from the record", () => {
    expect(a.paintedSky).toEqual({ look: "cloudy", cloud: 0.8 });
    expect(a.stars).toBe(0.3);
    expect(a.still).toBe(RECORD.image);
    expect(a.size).toEqual([2560, 1440]);
  });

  it("tells the Room model about it in the bundled room list's shape", () => {
    expect(paintedContext({ words: WORDS }, a, "local")).toBe(
      `The room's painted Still: "${WORDS}". Lamps: "lamp" (desk), "lamp2" (pendant). Steam: "cup". Time zone: local.`,
    );
  });
});

describe("the Veil's stage line", () => {
  it("follows the first go, then says One more go", () => {
    expect(paintStage(0)).toEqual({ stage: "Reading your words", retry: false });
    expect(paintStage(5).stage).toBe("Painting");
    expect(paintStage(24)).toEqual({ stage: "Finding the windows again", retry: true });
    expect(paintStage(500).retry).toBe(true);
  });
});
