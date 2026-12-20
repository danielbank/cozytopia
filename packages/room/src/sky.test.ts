import { describe, expect, it } from "vitest";
import { skyLook, starField } from "./sky";

const DAY = 0,
  NIGHT = 1;

describe("what shows in the Sky", () => {
  it("a clear night is full of stars and no Veil; a clear day shows neither", () => {
    expect(skyLook(0, 0, NIGHT)).toEqual({ stars: 1, veil: 0 });
    expect(skyLook(0, 0, DAY)).toEqual({ stars: 0, veil: 0 });
  });

  it("stars come out at dusk and thin as cloud thickens", () => {
    expect(skyLook(0, 0, 0.3).stars).toBe(0);
    expect(skyLook(0, 0, 0.6).stars).toBeGreaterThan(0);
    expect(skyLook(0, 0, 0.6).stars).toBeLessThan(1);
    expect(skyLook(0.5, 0, NIGHT).stars).toBeCloseTo(0.25);
    expect(skyLook(1, 0, NIGHT).stars).toBe(0);
  });

  it("a dry sky shows the Veil only once it's overcast", () => {
    expect(skyLook(0.5, 0, DAY).veil).toBe(0);
    expect(skyLook(0.7, 0, DAY).veil).toBeGreaterThan(0);
    expect(skyLook(0.9, 0, DAY).veil).toBe(0.9);
  });

  it("rain or snow always shows the Veil, at the cover it brings", () => {
    // Light rain brings about 0.69 cover, under the dry threshold: it still veils.
    expect(skyLook(0.69, 0.3, DAY).veil).toBeCloseTo(0.69);
    expect(skyLook(1, 1, NIGHT)).toEqual({ stars: 0, veil: 1 });
  });

  it("never contradicts the Painted sky: painted cloud hides stars, a hazy one doesn't", () => {
    expect(skyLook(0, 0, NIGHT, { look: "cloudy", cloud: 0.6 }).stars).toBe(0);
    expect(skyLook(0, 0, NIGHT, { look: "cloudy", cloud: 0.3 }).stars).toBeCloseTo(0.49);
    expect(skyLook(0, 0, NIGHT, { look: "hazy", cloud: 0.1 }).stars).toBe(1);
  });
});

describe("a room's stars", () => {
  const sky = { x: 0.2, y: 0.1, w: 0.5, h: 0.3 };

  it("sit inside the Sky's bounds and are the same every visit", () => {
    const a = starField(sky, 0.5, "kyiv");
    expect(a.length).toBeGreaterThan(0);
    for (const s of a) {
      expect(s.x).toBeGreaterThanOrEqual(0.2);
      expect(s.x).toBeLessThanOrEqual(0.7);
      expect(s.y).toBeGreaterThanOrEqual(0.1);
      expect(s.y).toBeLessThanOrEqual(0.4);
    }
    expect(starField(sky, 0.5, "kyiv")).toEqual(a);
  });

  it("a remote sky shows many times a big city's", () => {
    expect(starField(sky, 0.9, "x").length).toBeGreaterThan(starField(sky, 0.1, "x").length * 5);
  });
});
