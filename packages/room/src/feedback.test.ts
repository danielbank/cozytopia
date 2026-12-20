import { describe, expect, it } from "vitest";
import { FEEDBACK_LABELS, isFeedbackLabel, isSpanId } from "./feedback";

describe("feedback labels", () => {
  it("are a 👎, the five reasons, and taking it back", () => {
    expect(FEEDBACK_LABELS).toEqual(["down", "not-asked", "music", "picture", "stickies", "unkind-unsafe", "taken-back"]);
    expect(isFeedbackLabel("music")).toBe(true);
    expect(isFeedbackLabel("Music")).toBe(false);
    expect(isFeedbackLabel("anything typed")).toBe(false);
  });

  it("take a span id only as OpenTelemetry writes it", () => {
    expect(isSpanId("298ec95a897bcfd1")).toBe(true);
    expect(isSpanId("298EC95A897BCFD1")).toBe(false);
    expect(isSpanId("298ec95a")).toBe(false);
    expect(isSpanId(null)).toBe(false);
  });
});
