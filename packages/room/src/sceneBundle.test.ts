import { describe, expect, it } from "vitest";
import { manifestFromSceneConfig } from "./sceneBundle";

// The shape of a designer's scene bundle (scene-config.json), trimmed.
const CONFIG = {
  room: {
    id: "room-611",
    title: "Room 611 · Opera Parlor",
    subtitle: "French casement balcony",
    aspectRatio: "16:9",
    baseImage: "room-611-opera-base.jpg",
  },
  anchors: {
    windowBounds: { x: 0.16, y: 0.002, w: 0.354, h: 0.695 },
    windowPanes: [
      [
        { x: 0.211, y: 0.002 },
        { x: 0.331, y: 0.002 },
        { x: 0.331, y: 0.681 },
      ],
      [
        { x: 0.361, y: 0.002 },
        { x: 0.474, y: 0.002 },
        { x: 0.361, y: 0.678 },
      ],
    ],
    lampCenter: { x: 0.804, y: 0.386 },
    teacupPoint: { x: 0.67, y: 0.69 },
  },
  presets: [],
};

describe("manifestFromSceneConfig: a designer's scene bundle becomes a room", () => {
  it("uses the base image as the still and the window panes as the weather mask", () => {
    const m = manifestFromSceneConfig(CONFIG);
    expect(m.name).toBe("Room 611 · Opera Parlor");
    expect(m.files).toEqual({ still: "room-611-opera-base.jpg" });
    expect(m.windows).toEqual([
      [
        [0.211, 0.002],
        [0.331, 0.002],
        [0.331, 0.681],
      ],
      [
        [0.361, 0.002],
        [0.474, 0.002],
        [0.361, 0.678],
      ],
    ]);
  });

  it("turns the lamp into a warm Lamp and the teacup into a steam mark", () => {
    const m = manifestFromSceneConfig(CONFIG);
    expect(m.lamps).toMatchObject([{ name: "lamp", x: 0.804, y: 0.386, bulb: "warm" }]);
    expect(m.props).toEqual([{ name: "teacup", x: 0.67, y: 0.69, kind: "steam" }]);
  });

  it("takes what the bundle lacks (time zone, place, vibe card) from a room.json beside it", () => {
    const m = manifestFromSceneConfig(CONFIG, { timezone: "Europe/Paris", place: "Paris", name: "Opera Parlor" });
    expect(m).toMatchObject({ timezone: "Europe/Paris", place: "Paris", name: "Opera Parlor" });
    expect(m.files).toEqual({ still: "room-611-opera-base.jpg" }); // the bundle's own files stay
  });

  it("drops panes and points that aren't fractions of the image", () => {
    const bad = {
      ...CONFIG,
      anchors: {
        ...CONFIG.anchors,
        windowPanes: [
          [
            { x: 0.2, y: 0.1 },
            { x: 900, y: 40 },
            { x: 0.3, y: 0.5 },
          ],
          [{ x: 0.1, y: 0.1 }],
        ],
        teacupPoint: { x: "here" },
      },
    };
    const m = manifestFromSceneConfig(bad as never);
    expect(m.windows).toEqual([]);
    expect(m.props).toEqual([]);
  });
});

// Her second bundle's shape (v1.0.0): top-level title/location, panes as
// { points: [[x, y]…] }, the lamp under lamp.emitter, steam at steamOrigin,
// and no image name (the folder's image is passed in).
const V1 = {
  version: "1.0.0",
  title: "Sheltered Glass Lanai",
  location: "Hana Kai Maui — Looking Southeast Across Hana Bay",
  anchors: {
    windowPanes: [
      {
        id: "center-bay",
        isGlass: false,
        points: [
          [0.278, 0.132],
          [0.816, 0.132],
          [0.816, 0.646],
          [0.278, 0.646],
        ],
      },
      {
        id: "left-top",
        isGlass: true,
        points: [
          [0.1, 0.1],
          [0.2, 0.1],
          [0.2, 0.3],
        ],
      },
    ],
    lamp: { emitter: { x: 0.772, y: 0.274 } },
    steamOrigin: { x: 0.695, y: 0.835, width: 0.026 },
  },
};

describe("manifestFromSceneConfig: the v1.0.0 bundle shape", () => {
  it("reads its title, location, panes, lamp and steam, with the folder's image", () => {
    const m = manifestFromSceneConfig(V1 as never, {}, "base-scene.jpg");
    expect(m.name).toBe("Sheltered Glass Lanai");
    expect(m.place).toBe("Hana Kai Maui — Looking Southeast Across Hana Bay");
    expect(m.files).toEqual({ still: "base-scene.jpg" });
    expect(m.windows).toEqual([
      [
        [0.278, 0.132],
        [0.816, 0.132],
        [0.816, 0.646],
        [0.278, 0.646],
      ],
      [
        [0.1, 0.1],
        [0.2, 0.1],
        [0.2, 0.3],
      ],
    ]);
    expect(m.lamps).toMatchObject([{ name: "lamp", x: 0.772, y: 0.274, bulb: "warm" }]);
    expect(m.props).toEqual([{ name: "mug", x: 0.695, y: 0.835, kind: "steam" }]);
  });
});

// Her third bundle's shape: everything at the top level (no `anchors`),
// name / vantageNote / imageFileName, panes as { polygon }, the lamp emitter
// as an [x, y] pair, and `steamOrigins` as a list.
const FLAT = {
  id: "corner-desk",
  name: "Corner Window Desk",
  vantageNote: "The Tokyo Towers · West Upper Floor · Kachidoki, Chuo Ward",
  imageFileName: "corner-desk-base.jpg",
  windowPanes: [
    {
      id: "left-outer",
      polygon: [
        [0.072, 0],
        [0.191, 0],
        [0.216, 0.026],
        [0.216, 0.728],
        [0.072, 0.784],
      ],
    },
  ],
  lamp: { emitter: [0.286, 0.61], aimAngle: 64 },
  steamOrigins: [[0.258, 0.836]],
};

describe("manifestFromSceneConfig: the flat bundle shape", () => {
  it("reads its name, place, image, panes, lamp and steam", () => {
    const m = manifestFromSceneConfig(FLAT as never, {}, "something-else.jpg");
    expect(m.name).toBe("Corner Window Desk");
    expect(m.place).toBe("The Tokyo Towers · West Upper Floor · Kachidoki, Chuo Ward");
    expect(m.files).toEqual({ still: "corner-desk-base.jpg" }); // its own image name wins
    expect(m.windows).toEqual([
      [
        [0.072, 0],
        [0.191, 0],
        [0.216, 0.026],
        [0.216, 0.728],
        [0.072, 0.784],
      ],
    ]);
    expect(m.lamps).toMatchObject([{ name: "lamp", x: 0.286, y: 0.61, bulb: "warm" }]);
    expect(m.props).toEqual([{ name: "teacup", x: 0.258, y: 0.836, kind: "steam" }]);
  });
});

describe("manifestFromSceneConfig: which panes are glass (where rain beads)", () => {
  it("leaves out panes marked open air", () => {
    const m = manifestFromSceneConfig(V1 as never, {}, "base-scene.jpg");
    expect(m.windows).toHaveLength(2); // weather still shows through the open bay
    expect(m.glass).toEqual([
      [
        [0.1, 0.1],
        [0.2, 0.1],
        [0.2, 0.3],
      ],
    ]);
  });

  it("treats panes without the flag as glass (so every window beads)", () => {
    expect(manifestFromSceneConfig(CONFIG).glass).toBeUndefined();
    expect(manifestFromSceneConfig(FLAT as never).glass).toBeUndefined();
  });

  it("an all-open room has no glass at all", () => {
    const open = { ...V1, anchors: { ...V1.anchors, windowPanes: [V1.anchors.windowPanes[0]] } };
    expect(manifestFromSceneConfig(open as never, {}, "x.jpg").glass).toEqual([]);
  });
});

// The San Francisco parlor's shape: a `scene` block (name, subtitle,
// baseImage, a numeric aspectRatio), panes as { id, label, points } with an
// open balcony doorway among them, the lamp emitter as [x, y], and steam
// under `steam.origin`.
const SF = {
  schemaVersion: 1,
  scene: {
    id: "parlor-balcony",
    name: "Parlor Balcony",
    subtitle: "Edwardian corner parlor",
    baseImage: "base-scene.jpg",
    aspectRatio: 1.7916666666666667,
  },
  anchors: {
    windowPanes: [
      {
        id: "pb-fl-1",
        label: "French Door L1",
        points: [
          [0.3, 0.1],
          [0.35, 0.1],
          [0.35, 0.3],
          [0.3, 0.3],
        ],
      },
      {
        id: "pb-open-door",
        label: "Balcony Doorway",
        points: [
          [0.4, 0.1],
          [0.5, 0.1],
          [0.5, 0.7],
          [0.4, 0.7],
        ],
      },
    ],
    lamp: { type: "floor", emitter: [0.127, 0.375] },
    steam: { origin: [0.214, 0.724], scale: 0.82 },
  },
};

describe("manifestFromSceneConfig: the scene-block shape (San Francisco parlor)", () => {
  it("reads its name, place, image, panes, lamp and steam", () => {
    const m = manifestFromSceneConfig(SF as never, {}, "other.jpg");
    expect(m.name).toBe("Parlor Balcony");
    expect(m.place).toBe("Edwardian corner parlor");
    expect(m.files).toEqual({ still: "base-scene.jpg" });
    expect(m.windows).toHaveLength(2);
    expect(m.lamps).toMatchObject([{ name: "lamp", x: 0.127, y: 0.375, bulb: "warm" }]);
    expect(m.props).toEqual([{ name: "teacup", x: 0.214, y: 0.724, kind: "steam" }]);
  });

  it("treats a pane named as an open doorway as open air (no beads), the rest as glass", () => {
    const m = manifestFromSceneConfig(SF as never);
    expect(m.glass).toEqual([
      [
        [0.3, 0.1],
        [0.35, 0.1],
        [0.35, 0.3],
        [0.3, 0.3],
      ],
    ]);
  });
});

describe("manifestFromSceneConfig: an anchors block that leaves things at the top level", () => {
  it("reads panes, lamp and steam from the top level when the anchors block lacks them", () => {
    const split = {
      title: "Split",
      windowPanes: [
        [
          [0.1, 0.1],
          [0.3, 0.1],
          [0.3, 0.4],
        ],
      ],
      lamp: { emitter: [0.5, 0.5] },
      steam: { origin: [0.6, 0.7] },
      anchors: { other: true },
    };
    const m = manifestFromSceneConfig(split as never, {}, "x.jpg");
    expect(m.windows).toEqual([
      [
        [0.1, 0.1],
        [0.3, 0.1],
        [0.3, 0.4],
      ],
    ]);
    expect(m.lamps).toMatchObject([{ name: "lamp", x: 0.5, y: 0.5, bulb: "warm" }]);
    expect(m.props).toEqual([{ name: "teacup", x: 0.6, y: 0.7, kind: "steam" }]);
  });

  it("prefers the anchors block when both have them", () => {
    const both = { ...CONFIG, lampCenter: { x: 0.1, y: 0.1 } };
    expect(manifestFromSceneConfig(both as never).lamps).toMatchObject([{ name: "lamp", x: 0.804, y: 0.386, bulb: "warm" }]);
  });

  it("prefers the anchors block even when the top level spells the anchor differently", () => {
    const stray = { ...V1, lampCenter: { x: 0.1, y: 0.1 }, teacupPoint: { x: 0.2, y: 0.2 } };
    const m = manifestFromSceneConfig(stray as never, {}, "base-scene.jpg");
    expect(m.lamps).toMatchObject([{ name: "lamp", x: 0.772, y: 0.274, bulb: "warm" }]);
    expect(m.props).toEqual([{ name: "mug", x: 0.695, y: 0.835, kind: "steam" }]);
  });
});

// The Munnar corner desk: everything inside one `scene` block, panes and points as {x, y}.
const MUNNAR = {
  version: "1.0",
  scene: {
    id: "corner-desk",
    title: "Corner Teakwood Desk & L-Casement",
    baseImage: "scene-base.jpg",
    windowPanes: [
      {
        id: "r1-main-open",
        label: "Left Open Casement",
        points: [
          { x: 0.149, y: 0 },
          { x: 0.376, y: 0.068 },
          { x: 0.149, y: 0.704 },
        ],
      },
      {
        id: "r1-cl-1",
        label: "Corner Left R1C1",
        points: [
          { x: 0.441, y: 0.082 },
          { x: 0.469, y: 0.097 },
          { x: 0.441, y: 0.24 },
        ],
      },
    ],
    lamp: { emitter: { x: 0.155, y: 0.55 } },
    steamOrigin: { x: 0.198, y: 0.722 },
  },
};

describe("manifestFromSceneConfig: the all-in-scene shape (Munnar corner desk)", () => {
  it("reads its title, image, panes, lamp and steam from the scene block", () => {
    const m = manifestFromSceneConfig(MUNNAR as never, {}, "other.jpg");
    expect(m.name).toBe("Corner Teakwood Desk & L-Casement");
    expect(m.files).toEqual({ still: "scene-base.jpg" });
    expect(m.windows).toHaveLength(2);
    expect(m.lamps).toMatchObject([{ name: "lamp", x: 0.155, y: 0.55, bulb: "warm" }]);
    expect(m.props).toEqual([{ name: "mug", x: 0.198, y: 0.722, kind: "steam" }]);
  });

  it("treats the open casement as open air and the corner panes as glass", () => {
    const m = manifestFromSceneConfig(MUNNAR as never);
    expect(m.glass).toEqual([
      [
        [0.441, 0.082],
        [0.469, 0.097],
        [0.441, 0.24],
      ],
    ]);
  });
});

// The Biscayne chart nook: a `scene` block naming its image as `imageFile`, and a bare `lampEmitter` in the anchors.
const BISCAYNE = {
  schemaVersion: 1,
  scene: { id: "chart-nook", title: "Starboard Navigation & Chart Nook", imageFile: "starboard-chart-nook.jpg", aspectRatio: "16:9" },
  anchors: {
    horizonY: 0.415,
    windowPanes: [
      {
        id: "left-pano",
        label: "Left Panoramic Window",
        points: [
          { x: 0.122, y: 0.12 },
          { x: 0.357, y: 0.166 },
          { x: 0.357, y: 0.578 },
        ],
      },
    ],
    lampshadePolygon: [
      { x: 0.646, y: 0.313 },
      { x: 0.69, y: 0.313 },
      { x: 0.715, y: 0.431 },
    ],
    lampEmitter: { x: 0.668, y: 0.38 },
    steamOrigin: { x: 0.576, y: 0.822 },
  },
};

describe("manifestFromSceneConfig: the bare-lampEmitter shape (Biscayne chart nook)", () => {
  it("reads its title, image, panes, lamp and steam", () => {
    const m = manifestFromSceneConfig(BISCAYNE as never, {}, "other.jpg");
    expect(m.name).toBe("Starboard Navigation & Chart Nook");
    expect(m.files).toEqual({ still: "starboard-chart-nook.jpg" });
    expect(m.windows).toHaveLength(1);
    expect(m.lamps).toMatchObject([{ name: "lamp", x: 0.668, y: 0.38, bulb: "warm" }]);
    expect(m.props).toEqual([{ name: "mug", x: 0.576, y: 0.822, kind: "steam" }]);
  });
});

// The Jiufen teahouse: top-level `title` / `baseImage`, panes as {points: [{x, y}…]},
// a hanging silk lantern whose `coneSpread` scales its usual width beside
// `upwardStrength` / `downwardStrength`, and steam as `steam.primary`.
const JIUFEN = {
  id: "jiufen-teahouse",
  title: "Jiufen Hillside Teahouse Window",
  location: "Jiufen, New Taipei",
  baseImage: "jiufen-hillside-teahouse.jpg",
  anchors: {
    windowPanes: [
      {
        id: "jf-center",
        label: "Center Panorama",
        points: [
          { x: 0.31, y: 0.19 },
          { x: 0.71, y: 0.19 },
          { x: 0.71, y: 0.79 },
        ],
      },
    ],
    lamp: {
      type: "lantern",
      label: "Red-Tasseled Silk Lantern",
      emitter: { x: 0.246, y: 0.18 },
      coneSpread: 1.15,
      upwardStrength: 0.55,
      downwardStrength: 0.82,
      cutbackRadius: 0.44,
    },
    steam: { primary: { x: 0.475, y: 0.818 }, secondary: { x: 0.516, y: 0.814 } },
  },
};

describe("manifestFromSceneConfig: the top-level baseImage shape (Jiufen teahouse)", () => {
  it("reads its title, place, image, panes and the cup's steam", () => {
    const m = manifestFromSceneConfig(JIUFEN as never, {}, "other.jpg");
    expect(m.name).toBe("Jiufen Hillside Teahouse Window");
    expect(m.place).toBe("Jiufen, New Taipei");
    expect(m.files).toEqual({ still: "jiufen-hillside-teahouse.jpg" });
    expect(m.windows).toHaveLength(1);
    expect(m.props).toEqual([{ name: "teacup", x: 0.475, y: 0.818, kind: "steam" }]);
  });

  it("hangs the silk lantern as a pendant, its spread a multiple of the usual and its up cone from the two strengths", () => {
    const [lamp] = manifestFromSceneConfig(JIUFEN as never).lamps!;
    expect(lamp).toMatchObject({ name: "lamp", x: 0.246, y: 0.18, fixture: "pendant" });
    const t = lamp!.throws![0]!;
    expect(t.spread).toBeCloseTo(((62 * Math.PI) / 180) * 1.15);
    expect(t.spread).toBeLessThan(Math.PI); // a cone, not light all round
    expect(t.up).toBeCloseTo(0.55 / 0.82);
    expect(t.reach).toBe(0.44);
  });
});
