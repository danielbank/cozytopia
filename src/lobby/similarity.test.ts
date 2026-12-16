import { describe, expect, it } from "vitest";
import { jaroWinkler } from "./similarity";

describe("jaroWinkler", () => {
  it("is 1 for the same word and 0 for nothing in common", () => {
    expect(jaroWinkler("paris", "paris")).toBe(1);
    expect(jaroWinkler("abc", "xyz")).toBe(0);
    expect(jaroWinkler("", "paris")).toBe(0);
  });

  it("matches the textbook values", () => {
    expect(jaroWinkler("martha", "marhta")).toBeCloseTo(0.961, 3);
    expect(jaroWinkler("dwayne", "duane")).toBeCloseTo(0.84, 3);
    expect(jaroWinkler("dixon", "dicksonx")).toBeCloseTo(0.813, 3);
  });

  it("is the same either way round", () => {
    expect(jaroWinkler("mara", "marrakech")).toBeCloseTo(jaroWinkler("marrakech", "mara"), 10);
  });
});
