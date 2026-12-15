import { describe, expect, it } from "vitest";
import { chipLabel } from "./chipLabel";

describe("a Lead swap chip", () => {
  it("reads as written while the voice it swaps out is playing", () => {
    expect(chipLabel("flute instead of vibes", "vibes")).toBe("flute instead of vibes");
    expect(chipLabel("flute instead of vibraphone", "vibes")).toBe("flute instead of vibraphone");
  });
  it("names what's playing now after a change by hand", () => {
    expect(chipLabel("flute instead of vibes", "harp")).toBe("flute instead of harp");
  });
  it("hides when the voice it offers is already playing", () => {
    expect(chipLabel("flute instead of vibes", "flute")).toBeNull();
    expect(chipLabel("Vibes instead of the flute", "vibes")).toBeNull();
  });
  it("leaves every other chip alone, and any chip while the Lead is out", () => {
    expect(chipLabel("bring the rain", "flute")).toBe("bring the rain");
    expect(chipLabel("rain instead of snow", "flute")).toBe("rain instead of snow");
    expect(chipLabel("flute instead of vibes", null)).toBe("flute instead of vibes");
  });
});
