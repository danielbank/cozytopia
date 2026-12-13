import { describe, expect, it } from "vitest";
import { failureMessage, isResting } from "./resting";

describe("resting", () => {
  it("turns a rate limit or a spent budget into Resting, and nothing else", () => {
    expect(isResting(failureMessage(429, "<html>Too Many Requests</html>"))).toBe(true);
    expect(isResting(failureMessage(402, ""))).toBe(true);
    expect(isResting(failureMessage(500, JSON.stringify({ error: "quota_for_entity_exceeded" })))).toBe(true);
    expect(isResting(failureMessage(500, JSON.stringify({ error: "Unknown error" })))).toBe(false);
    expect(isResting("Failed to fetch")).toBe(false);
  });

  it("keeps the server's own error, and names a missing key", () => {
    expect(failureMessage(500, JSON.stringify({ error: "bad prompt" }))).toBe("bad prompt");
    expect(failureMessage(503, "")).toBe("HTTP 503");
    expect(failureMessage(401, "")).toMatch(/No API key/);
  });
});
