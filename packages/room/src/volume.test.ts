import { describe, expect, it } from "vitest";
import { volumeGain } from "@cozytopia/music/engine";
import { DEFAULT_VOLUME, VOLUME_KEY, loadVolume, resumesAfterPause, saveVolume } from "./volume";

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

describe("master volume", () => {
  it("is remembered between visits", () => {
    const s = memory();
    saveVolume(0.35, s);
    expect(loadVolume(s)).toBe(0.35);
  });

  it("defaults when nothing usable is stored", () => {
    expect(loadVolume(memory())).toBe(DEFAULT_VOLUME);
    expect(loadVolume(null)).toBe(DEFAULT_VOLUME);
    for (const bad of ["loud", "1.5", "-0.2", "NaN"]) {
      const s = memory();
      s.m.set(VOLUME_KEY, bad);
      expect(loadVolume(s)).toBe(DEFAULT_VOLUME);
    }
  });

  it("clamps what it saves and survives blocked storage", () => {
    const s = memory();
    saveVolume(4, s);
    expect(loadVolume(s)).toBe(1);
    saveVolume(Number.NaN, s);
    expect(loadVolume(s)).toBe(1);
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(() => saveVolume(0.5, blocked)).not.toThrow();
    expect(loadVolume(blocked)).toBe(DEFAULT_VOLUME);
  });

  it("maps to gain squared, so the low end is usable", () => {
    expect(volumeGain(0)).toBe(0);
    expect(volumeGain(0.5)).toBeCloseTo(0.25);
    expect(volumeGain(1)).toBe(1);
    expect(volumeGain(2)).toBe(1);
    expect(volumeGain(Number.NaN)).toBe(0);
  });
});

describe("what ends a pause", () => {
  it("a new room brings the sound back; a Patch leaves the pause alone", () => {
    expect(resumesAfterPause("new-room")).toBe(true);
    expect(resumesAfterPause("patch")).toBe(false);
  });
});
