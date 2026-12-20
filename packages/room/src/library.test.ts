import { describe, expect, it } from "vitest";
import { playerReset, playerVoice } from "./library";

describe("a Player's voice from the model", () => {
  it("sets the part's sound, retired names mapped to the nearest", () => {
    expect(playerVoice("keys", "felt")).toEqual({ keysTone: "osiris" });
    expect(playerVoice("keys", "jrhodes")).toEqual({ keysTone: "jrhodes" });
    expect(playerVoice("bass", "upright")).toEqual({ bassSound: "sneakybass" });
    expect(playerVoice("lead", "sax")).toEqual({ leadVoice: "flute" });
    expect(playerVoice("lead", "xylophone")).toEqual({ leadVoice: "vibes" });
  });

  it("names the drums' kit; an unknown or missing voice sets nothing", () => {
    expect(playerVoice("drums", "brushes")).toEqual({ kit: "brushes" });
    expect(playerVoice("drums", "cowbell")).toEqual({});
    expect(playerVoice("keys", "kazoo")).toEqual({});
    expect(playerVoice("lead", undefined)).toEqual({});
    // A sound for another part doesn't cross over.
    expect(playerVoice("bass", "flute")).toEqual({});
  });
});

describe("a Player going away", () => {
  it("puts back only the drums' kit it named, so a retired Beat's kit outlives a re-declared drums Player", () => {
    expect(playerReset("drums", "brushes")).toEqual({ kit: "auto" });
    expect(playerReset("drums", undefined)).toEqual({});
    expect(playerReset("drums", "cowbell")).toEqual({});
  });

  it("puts the keys' and bass's sound and the lead's style back to the defaults", () => {
    expect(playerReset("keys", "rhodes")).toHaveProperty("keysTone");
    expect(playerReset("bass", undefined)).toHaveProperty("bassSound");
    expect(playerReset("lead", "flute")).toHaveProperty("leadTalk");
  });
});
