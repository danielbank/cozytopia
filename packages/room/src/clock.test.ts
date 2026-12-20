import { describe, expect, it } from "vitest";
import { localHour } from "./clock";

const AT = new Date("2026-12-11T17:30:00Z");

describe("localHour", () => {
  it("is the place's own time of day, as hours", () => {
    expect(localHour("Asia/Tokyo", AT)).toBe(2.5); // UTC+9 → 2:30am
    expect(localHour("America/Phoenix", AT)).toBe(10.5); // UTC−7, no daylight saving
    expect(localHour("Europe/Paris", AT)).toBe(18.5); // UTC+1 in December
  });

  it("is null for a time zone that doesn't exist", () => {
    expect(localHour("Mars/Olympus_Mons", AT)).toBeNull();
    expect(localHour("", AT)).toBeNull();
  });

  it('"local" is the device\'s own clock', () => {
    const d = new Date(2026, 11, 11, 7, 15);
    expect(localHour("local", d)).toBe(7.25);
  });
});
