import { describe, expect, it } from "vitest";
import { maskSizeFor } from "./stills";

describe("maskSizeFor: a mask drawn from window polygons has the still's shape", () => {
  it("matches the still's aspect ratio", () => {
    const [w, h] = maskSizeFor([1376, 768]);
    expect(w / h).toBeCloseTo(1376 / 768, 2);
    const [w2, h2] = maskSizeFor([1264, 848]);
    expect(w2 / h2).toBeCloseTo(1264 / 848, 2);
  });

  it("falls back to 16:9 when the size isn't known", () => {
    expect(maskSizeFor(undefined)).toEqual([1600, 900]);
    expect(maskSizeFor([0, 0])).toEqual([1600, 900]);
  });
});
