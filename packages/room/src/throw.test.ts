import { describe, expect, it } from "vitest";
import { manifestFromSceneConfig } from "./sceneBundle";
import { bulbOf, fixtureOf, lampMark, lightAt, placeThrow, throwAt, throwStrength, tintOf, translucencyOf, type Throw } from "./throw";

const deg = (d: number) => (d * Math.PI) / 180;
const BOX = { x: 0, y: 0, w: 1000, h: 500 };
const SHADE = [
  [0.38, 0.52],
  [0.43, 0.52],
  [0.44, 0.6],
  [0.37, 0.6],
];

describe("a Lamp's vocabulary", () => {
  it('reads a Bulb, with the old "candle" as a flame', () => {
    expect(bulbOf("warm")).toBe("warm");
    expect(bulbOf("candle")).toBe("flame");
    expect(bulbOf("laser")).toBeNull();
  });

  it("folds table-lamp styles into desk, and names the other Fixtures", () => {
    for (const t of ["table", "banker", "mosaic", "filigree", "Brass Banker's Lamp"]) expect(fixtureOf(t)).toBe("desk");
    expect(fixtureOf("pendant")).toBe("pendant");
    expect(fixtureOf("dome")).toBe("ceiling");
    expect(fixtureOf("Wrought-Iron Wall Sconce")).toBe("sconce");
    expect(fixtureOf("floor")).toBe("floor");
    expect(fixtureOf("Red-Tasseled Silk Lantern")).toBe("pendant"); // it hangs
    expect(fixtureOf("Pedestal Brass Lantern")).toBe("desk");
    expect(fixtureOf("lantern")).toBeNull(); // hanging or standing: the label says which
    expect(fixtureOf(42)).toBeNull();
  });

  it("gives a room file's bare Lamp its Fixture's usual Throw, and an old candle a flame", () => {
    const desk = lampMark({ x: 0.4, y: 0.5 });
    expect(desk).toMatchObject({ fixture: "desk", bulb: "warm" });
    expect(desk.throws).toHaveLength(1);
    expect(desk.throws[0]!.aim).toBeCloseTo(Math.PI / 2); // down
    const candle = lampMark({ x: 0.4, y: 0.5, kind: "candle" });
    expect(candle).toMatchObject({ fixture: "candle", bulb: "flame" });
    expect(candle.throws[0]!.spread).toBeGreaterThanOrEqual(Math.PI); // all round
  });

  it("takes a shade's tint and translucency from what it's made of", () => {
    expect(tintOf("emerald-glass")).toEqual([110, 210, 130]);
    expect(tintOf(undefined, "Vintage Green Glass Banker's Lamp")).toEqual([110, 210, 130]);
    expect(tintOf("Vintage Brass Desk Lamp")).toBeUndefined();
    expect(translucencyOf("pierced-brass")).toBeLessThan(translucencyOf("Vintage Brass Desk Lamp"));
    expect(translucencyOf("Vintage Brass Desk Lamp")).toBeLessThan(translucencyOf("warm-silk"));
  });
});

describe("where a Throw's light falls", () => {
  const down: Throw = { x: 0.5, y: 0.2, aim: Math.PI / 2, spread: deg(45), reach: 0.5, up: 0.3 };
  const t = placeThrow(down, BOX); // emitter at (500, 100), reach 500 px

  it("is brightest near the Lamp and fades to nothing at its reach", () => {
    expect(throwAt(500, 150, t)).toBeGreaterThan(throwAt(500, 400, t));
    expect(throwAt(500, 100 + 500, t)).toBe(0);
  });

  it("falls inside the cone, not beside it", () => {
    expect(throwAt(500, 250, t)).toBeGreaterThan(0.4); // straight down
    expect(throwAt(700, 110, t)).toBe(0); // out to the side, beyond the spread
  });

  it("sends a weaker, shorter cone out of the shade's other end", () => {
    const below = throwAt(500, 160, t);
    const above = throwAt(500, 40, t);
    expect(above).toBeGreaterThan(0);
    expect(above).toBeLessThan(below);
  });

  it("aims at the spot a designer marked, and carries on past it", () => {
    const aimed = placeThrow({ ...down, toward: [0.7, 0.6] }, BOX);
    expect(aimed.aim).toBeCloseTo(Math.atan2(300 - 100, 700 - 500));
    expect(aimed.reach).toBeGreaterThan(Math.hypot(200, 200));
  });

  it("lends steam and beads light only where a Throw reaches them, in its Bulb's colour", () => {
    const lamps = [{ rgb: [255, 190, 120] as [number, number, number], power: 0.8, throws: [t] }];
    expect(lightAt(500, 250, lamps).amount).toBeGreaterThan(0.3);
    lightAt(500, 250, lamps).rgb.forEach((c, i) => expect(c).toBeCloseTo([255, 190, 120][i]!));
    expect(lightAt(950, 480, lamps).amount).toBe(0);
    expect(lightAt(500, 250, [{ ...lamps[0]!, power: 0 }]).amount).toBe(0);
  });

  it("shows faintly by day and fully at night", () => {
    expect(throwStrength(0)).toBeGreaterThan(0);
    expect(throwStrength(0)).toBeLessThan(0.5);
    expect(throwStrength(1)).toBe(1);
  });
});

describe("a designer's lamp, in each shape it comes in, becomes one Lamp with a Throw", () => {
  const lampOf = (config: object) => {
    const lamps = manifestFromSceneConfig(config as never).lamps ?? [];
    return { lamps, main: lampMark(lamps[0]!) };
  };

  it("type, shade, a spread in half-turns, and up and down strengths", () => {
    const { main } = lampOf({
      anchors: {
        lamp: {
          type: "banker",
          label: "Brass Banker's Lamp",
          emitter: [0.4, 0.55],
          shade: SHADE,
          coneSpread: 0.25,
          upConeStrength: 0.34,
          downConeStrength: 0.98,
          cutbackRadius: 0.4,
        },
      },
    });
    expect(main.fixture).toBe("desk");
    expect(main.shade).toHaveLength(4);
    expect(main.throws[0]).toMatchObject({ x: 0.4, y: 0.55, reach: 0.4 });
    expect(main.throws[0]!.spread).toBeCloseTo(0.25 * Math.PI);
    expect(main.throws[0]!.up).toBeCloseTo(0.34 / 0.98);
  });

  it("a cone target, with its spread in radians and the shade's tint", () => {
    const { main } = lampOf({
      scene: {
        lamp: {
          emitter: { x: 0.15, y: 0.55 },
          coneTarget: { x: 0.2, y: 0.79 },
          shadePolygon: SHADE.map(([x, y]) => ({ x, y })),
          shadeTint: "emerald-glass",
          coneSpread: 0.74,
          cutbackRadius: 0.38,
        },
      },
    });
    expect(main.throws[0]!.toward).toEqual([0.2, 0.79]);
    expect(main.throws[0]!.spread).toBeCloseTo(0.74);
    expect(main.tint).toEqual([110, 210, 130]);
  });

  it("an aim angle, with the spread in degrees, and an upward spill", () => {
    const { main } = lampOf({
      lamp: {
        shadePolygon: SHADE,
        emitter: [0.812, 0.588],
        aimAngle: 90,
        coneSpread: 44,
        coneLength: 0.44,
        shadeTranslucency: 0.94,
        hasUpwardSpill: true,
      },
    });
    expect(main.throws[0]!.aim).toBeCloseTo(Math.PI / 2);
    expect(main.throws[0]!.spread).toBeCloseTo(deg(44));
    expect(main.throws[0]).toMatchObject({ reach: 0.44, up: 0.4 });
    expect(main.translucency).toBe(0.94);
  });

  it("separate up and down cones, by length", () => {
    const { main } = lampOf({
      anchors: {
        lamp: { emitter: { x: 0.27, y: 0.23 }, downConeSpread: 0.34, downConeLength: 0.72, upConeSpread: 0.22, upConeLength: 0.24 },
      },
    });
    expect(main.throws[0]).toMatchObject({ reach: 0.72 });
    expect(main.throws[0]!.up).toBeCloseTo(0.24 / 0.72);
    expect(main.throws[0]!.upSpread).toBeCloseTo(0.22 * Math.PI);
  });

  it("a bare emitter and shade: the Fixture's usual Throw", () => {
    const { main } = lampOf({ anchors: { lampCenter: { x: 0.804, y: 0.386 }, lampShadePolygon: SHADE.map(([x, y]) => ({ x, y })) } });
    expect(main.fixture).toBe("desk");
    expect(main.shade).toHaveLength(4);
    expect(main.throws[0]).toMatchObject(lampMark({ x: 0.804, y: 0.386 }).throws[0]!);
  });

  it("secondary fixtures become their own Lamps, one per Fixture", () => {
    const { lamps } = lampOf({
      anchors: {
        lampEmitter: { x: 0.668, y: 0.38 },
        lampConeSpread: 0.18,
        secondaryFixtures: [
          { id: "sconce-l", kind: "sconce", x: 0.05, y: 0.235, radius: 0.18 },
          { id: "dome-1", kind: "dome", x: 0.413, y: 0.018, radius: 0.14 },
          { id: "dome-2", kind: "dome", x: 0.62, y: 0.094, radius: 0.14 },
        ],
      },
    });
    expect(lamps.map((l) => [l.name, l.fixture, l.throws?.length])).toEqual([
      ["lamp", "desk", 1],
      ["sconce", "sconce", 1],
      ["ceiling", "ceiling", 2],
    ]);
  });

  it("a pendant's secondary emitters too", () => {
    const { lamps } = lampOf({
      anchors: {
        lamp: {
          type: "pendant",
          emitter: { x: 0.648, y: 0.236 },
          coneUpStrength: 0.24,
          coneDownStrength: 0.92,
          secondaryEmitters: [{ id: "loggia-wall-sconce", label: "Wrought-Iron Wall Sconce", x: 0.117, y: 0.256, radius: 0.2 }],
        },
      },
    });
    expect(lamps.map((l) => [l.name, l.fixture])).toEqual([
      ["lamp", "pendant"],
      ["sconce", "sconce"],
    ]);
  });
});
