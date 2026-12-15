import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./audio", () => ({ setSongSource: vi.fn() }));
const settings = { standard: "autumn-leaves", bpm: 80, swing: 0.5, swingStyle: "16th", bounce: 2, hour: 20 };
vi.mock("./vibe", () => ({ currentSettings: () => settings, vibeStore: { subscribe: vi.fn() } }));

const { roomNow, setlist, setlistAwaitRoom, setlistLeftRoom, setlistNewRoom, styleKey } = await import("./setlistBridge");

describe("the Setlist bridge", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("asks once the new room has settled", () => {
    const reset = vi.spyOn(setlist, "reset").mockResolvedValue();
    setlistNewRoom();
    vi.advanceTimersByTime(1600);
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it("never resets with the room it left while the next one loads, or from the lobby", () => {
    const reset = vi.spyOn(setlist, "reset").mockResolvedValue();
    setlistNewRoom();
    setlistAwaitRoom();
    vi.advanceTimersByTime(5000);
    setlistNewRoom();
    setlistLeftRoom();
    vi.advanceTimersByTime(5000);
    expect(reset).not.toHaveBeenCalled();
  });

  it("keys the style on the room's own Standard: a tempo nudge keeps it, another Standard changes it", () => {
    const at = (bpm: number) => {
      settings.bpm = bpm;
      return roomNow();
    };
    const key = (standard: string, bpm: number) => {
      settings.standard = standard;
      return styleKey(standard, at(bpm));
    };
    expect(key("all-the-things", 62)).toBe(key("all-the-things", 90));
    expect(key("all-the-things", 75)).not.toBe(key("solar", 75));
    settings.standard = "all-the-things";
    for (const bpm of [62, 75, 90]) expect(at(bpm)!.pool[0]).toBe("all-the-things");
  });
});
