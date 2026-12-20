import { describe, expect, it, vi } from "vitest";
import { SETLIST_SYSTEM } from "@cozytopia/music/setlist";
import { writeSheets } from "./setlist";

const room = {
  mood: "minor",
  feel: "swing",
  pool: ["autumn-leaves", "misty"],
  centre: { bpm: 82, swing: 0.6, swingStyle: "16th", bounce: 2 },
  words: "a loft in the rain",
};
const sheet = (standard: string, tempo: number) => ({
  title: `Tea at ${tempo}`,
  standard,
  hook: { degrees: [3, 2, 1, 5], durations: [1, 1, 2, 4] },
  tempo,
  swingStyle: "16th",
  swing: 0.5,
  bounce: 2,
});

describe("the Setlist's batch call (model mocked)", () => {
  it("sends the server's own short prompt with the room, and returns the playable sheets", async () => {
    const reply = JSON.stringify({
      sheets: [sheet("autumn-leaves", 80), sheet("misty", 76), sheet("blue-bossa", 84), sheet("nope", 84), sheet("autumn-leaves", 88)],
    });
    const complete = vi.fn(async () => reply);
    const r = await writeSheets(complete, room);
    expect(complete).toHaveBeenCalledTimes(1);
    const [system, user] = complete.mock.calls[0] as unknown as [string, string];
    expect(system).toBe(SETLIST_SYSTEM);
    expect(user).toContain("autumn-leaves (Autumn Leaves)");
    expect(user).toContain("Room: a loft in the rain");
    // Outside the room's pool, or unknown: dropped.
    expect(r.ok && r.sheets.map((s) => s.standard)).toEqual(["autumn-leaves", "misty", "autumn-leaves"]);
  });

  it("refuses a room it can't read, without calling the model", async () => {
    const complete = vi.fn(async () => "");
    expect(await writeSheets(complete, { mood: "minor" })).toMatchObject({ ok: false, status: 400 });
    expect(complete).not.toHaveBeenCalled();
  });

  it("says so when the model wrote nothing playable", async () => {
    expect(await writeSheets(async () => "I'd love to help!", room)).toMatchObject({ ok: false, status: 502 });
  });
});
