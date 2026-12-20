import { describe, expect, it } from "vitest";
import { RECORDED_SCENES } from "./scenes";
import { makeSticky, makeVibe } from "./board/model";
import { QR_SCAN_MAX, linkFor, readFragment, readSnapshot } from "./share/snapshot";
import { makeRoomLink } from "./makeRoomLink";

const ORIGIN = "https://cozytopia.app";
const NOW = Date.parse("2026-12-17T15:00:00");
const SCENE = RECORDED_SCENES[2]!;
const OPTS = { today: "2026-12-17", now: NOW, sceneIds: RECORDED_SCENES.map((s) => s.id), defaultScene: RECORDED_SCENES[0]!.id };

/** What a friend's page reads from the link. */
async function opens(link: string) {
  const r = readSnapshot(await readFragment(link.slice(link.indexOf("#"))), OPTS);
  if (!r.ok) throw new Error(r.reason);
  return r.opened;
}

describe("make_room_link", () => {
  it("turns a quick scene and a greeting into a short Room link that adds just the greeting", async () => {
    const r = await makeRoomLink(
      { room: SCENE.id, greeting: "## Happy holidays, John!\nSee you in January.", color: "blush" },
      { origin: ORIGIN, now: NOW },
    );
    if (!r.ok) throw new Error(r.reason);
    expect(r.link.startsWith(`${ORIGIN}/#s=`)).toBe(true);
    expect(r).toMatchObject({ length: r.link.length, scannable: true, title: SCENE.title, dropped: [] });
    expect(r.length).toBeLessThan(400);
    const o = await opens(r.link);
    expect(o).toMatchObject({ roomOnly: true, room: { kind: "scene", id: SCENE.id } });
    expect(o.board).toBeUndefined();
    expect(o.stickies!.map((s) => [s.text, s.color, s.x, s.y])).toEqual([
      ["## Happy holidays, John!\nSee you in January.", "blush", 30, 25],
    ]);
  });

  it("gives every greeting its own id, so a friend who gets two cards keeps both", async () => {
    const a = await makeRoomLink({ room: SCENE.id, greeting: "one" }, { origin: ORIGIN, now: NOW });
    const b = await makeRoomLink({ room: SCENE.id, greeting: "two" }, { origin: ORIGIN, now: NOW });
    if (!a.ok || !b.ok) throw new Error("refused");
    expect(a.snapshot.stickies![0]!.id).not.toBe(b.snapshot.stickies![0]!.id);
  });

  it("keeps a Room link's own stickies and adds the greeting and extras clear of them", async () => {
    const theirs = makeSticky({ id: "from-mom", text: "Love, Mom", x: 30, y: 25 });
    const link = await linkFor(`${ORIGIN}/`, { v: 1, room: { scene: SCENE.id }, stickies: [theirs] });
    const r = await makeRoomLink(
      { room: link, greeting: "Merry Christmas!", stickies: ["Chapter 7 by Friday", " "] },
      { origin: ORIGIN, now: NOW },
    );
    if (!r.ok) throw new Error(r.reason);
    const got = (await opens(r.link)).stickies!;
    expect(got.map((s) => s.text)).toEqual(["Love, Mom", "Merry Christmas!", "Chapter 7 by Friday"]);
    const [mom, greet] = got;
    expect(greet!.x !== mom!.x || greet!.y !== mom!.y).toBe(true);
  });

  it("lays long stickies out by their real height, so none runs over another", async () => {
    const long = (c: string) => Array.from({ length: 16 }, (_, i) => `${c} line ${i}`).join("\n");
    const link = await linkFor(`${ORIGIN}/`, {
      v: 1,
      room: { scene: SCENE.id },
      stickies: [makeSticky({ id: "theirs", text: "Love, Mom", x: 8, y: 47 })],
    });
    const r = await makeRoomLink(
      { room: link, greeting: "Merry Christmas!", stickies: [long("b"), long("c")] },
      { origin: ORIGIN, now: NOW },
    );
    if (!r.ok) throw new Error(r.reason);
    const got = (await opens(r.link)).stickies!;
    const box = (s: (typeof got)[number]) => ({ x0: s.x, x1: s.x + (s.w / 1280) * 100, y0: s.y, y1: s.y + (s.h / 800) * 100 });
    for (let i = 0; i < got.length; i++)
      for (let j = i + 1; j < got.length; j++) {
        const [a, b] = [box(got[i]!), box(got[j]!)];
        expect(a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1).toBe(false);
      }
  });

  it("takes only the room and its stickies from a full Snapshot, and says what it left behind", async () => {
    const snapshot = {
      v: 1,
      room: { program: SCENE.program, vibe: { hour: 21 } },
      board: [makeVibe("rainy tokyo"), makeSticky({ id: "private", text: "my therapy notes" })],
      system: "System([])",
      level: "light",
      roughDay: "2026-12-17",
    };
    const r = await makeRoomLink({ room: snapshot, greeting: "hi" }, { origin: ORIGIN, now: NOW });
    if (!r.ok) throw new Error(r.reason);
    expect(r.dropped).toEqual(["its board (the sender's own stickies)", "its System (a plan)", "its plan level", "its Rough day"]);
    expect(Object.keys(r.snapshot).sort()).toEqual(["room", "stickies", "v"]);
    expect(JSON.stringify(r.snapshot)).not.toContain("therapy");
    const o = await opens(r.link);
    expect(o.room.kind).toBe("program");
    expect(o.vibe).toMatchObject({ hour: 21 });
  });

  it("says when a link is too long to scan", async () => {
    const r = await makeRoomLink(
      {
        room: { v: 1, room: { program: SCENE.program } },
        greeting: "x".repeat(1900),
        stickies: Array.from({ length: 6 }, (_, i) => `${i} ${Math.random().toString(36).repeat(40)}`),
      },
      { origin: ORIGIN, now: NOW },
    );
    expect(r.ok && r.length > QR_SCAN_MAX && !r.scannable).toBe(true);
  });

  it("refuses what it can't make a card from, saying why", async () => {
    const no = async (input: Parameters<typeof makeRoomLink>[0]) => {
      const r = await makeRoomLink(input, { origin: ORIGIN, now: NOW });
      return r.ok ? null : r.reason;
    };
    expect(await no({ room: "narnia", greeting: "hi" })).toMatch(/isn't a quick scene id or a Cozytopia link.*kyiv-podil/);
    expect(await no({ room: `${ORIGIN}/#s=!!`, greeting: "hi" })).toMatch(/couldn't be read/);
    expect(await no({ room: { v: 1, room: { prompt: "a cabin" } }, greeting: "hi" })).toMatch(/needs the model/);
    expect(await no({ room: { v: 1, room: { program: "nonsense" } }, greeting: "hi" })).toMatch(/couldn't be read/);
    expect(await no({ room: SCENE.id, greeting: "  " })).toMatch(/empty/);
    expect(await no({ room: SCENE.id, greeting: "hi", color: "rose" as never })).toMatch(
      /isn't a paper colour; use one of butter, mint, sky, blush/,
    );
    expect(await no({ room: SCENE.id, greeting: "hi", stickies: Array(7).fill("x") })).toMatch(/at most 6/);
  });
});
