import { describe, expect, it } from "vitest";
import { BASS_SOUNDS, KEYS_TONES, LEAD_VOICES, bassSoundOf, keysToneOf, leadVoiceOf } from "./instruments";
import { SAMPLE_NOTES } from "./sampleMaps";

describe("the band's sounds", () => {
  it("are the allowed ones only", () => {
    expect([...KEYS_TONES].sort()).toEqual(["jrhodes", "osiris", "pad", "piano", "rhodes"]);
    expect([...BASS_SOUNDS].sort()).toEqual(["electric", "sneakybass", "synth"]);
    expect([...LEAD_VOICES].sort()).toEqual(["flute", "harp", "vibes"]);
  });

  it("retired sounds map to the nearest the band has", () => {
    expect(keysToneOf("felt")).toBe("osiris");
    expect(bassSoundOf("upright")).toBe("sneakybass");
    expect(bassSoundOf("pastabass")).toBe("electric");
    expect(leadVoiceOf("sax")).toBe("flute");
    expect(leadVoiceOf("xylophone")).toBe("vibes");
  });

  it("allowed sounds pass through; unknown ones and junk don't", () => {
    for (const k of KEYS_TONES) expect(keysToneOf(k)).toBe(k);
    for (const b of BASS_SOUNDS) expect(bassSoundOf(b)).toBe(b);
    for (const l of LEAD_VOICES) expect(leadVoiceOf(l)).toBe(l);
    expect(keysToneOf("harpsichord")).toBeUndefined();
    expect(leadVoiceOf("toString")).toBeUndefined();
    expect(bassSoundOf(3)).toBeUndefined();
  });

  it("every sampled sound has its notes mapped, and no retired one does", () => {
    for (const name of ["piano", "osiris", "jrhodes", "sneakybass", "electric", "harp"]) expect(SAMPLE_NOTES).toHaveProperty(name);
    for (const name of ["upright", "sax", "xylophone"]) expect(SAMPLE_NOTES).not.toHaveProperty(name);
  });
});
