import { describe, expect, it } from "vitest";
import { RECORDED_SCENES } from "../scenes";
import { makeSticky, makeVibe, type BoardSticky } from "../board/model";
import { makeTimer, startTimer } from "../board/timer";
import { likedForSnapshot, likedFrom, loadLiked, mergeLiked, saveLiked, type LikedSong } from "../liked";
import { barOptions, pinBar, planSong, recolourSong, replaySong, songRecord } from "@cozytopia/music/sections";
import { getStandard } from "@cozytopia/music/standards";
import {
  cardChoices,
  encodeSnapshot,
  withoutSceneSamples,
  hasSnapshot,
  linkFor,
  readFragment,
  readSnapshot,
  readSystem,
  readableProgram,
  roomOnly,
  stopTimers,
  writeRoomLink,
  writeSnapshot,
  type Snapshot,
} from "./snapshot";

const TODAY = "2026-12-12";
const NOW = Date.parse("2026-12-12T15:00:00");
const OPTS = { today: TODAY, now: NOW, sceneIds: RECORDED_SCENES.map((s) => s.id), defaultScene: RECORDED_SCENES[0]!.id };
const SCENE = RECORDED_SCENES[1]!;

const board = (): BoardSticky[] => [
  makeVibe("rainy tokyo"),
  makeSticky({ id: "a", text: "## Notes\n- [ ] read ch. 7", origin: "user" }),
  makeSticky({ id: "today", text: "## Today\n- [ ] Bio lab", plan: { part: "today", why: "One list for today.", day: TODAY } }),
  makeSticky({ id: "temp", text: "scene sample", temporary: true }),
];

/** Through a real `#s=` link and back. */
async function roundTrip(snap: Snapshot) {
  const link = await linkFor("https://cozytopia.app/", snap);
  return readSnapshot(await readFragment(new URL(link).hash), OPTS);
}

describe("writing a Snapshot", () => {
  it("names an unchanged quick scene by id, leaves temporary stickies out, and keeps Rough day only if it's today", () => {
    const s = writeSnapshot({
      scene: SCENE.id,
      program: SCENE.program,
      hand: { bpm: 70 },
      stickies: board(),
      roughDay: TODAY,
      today: TODAY,
      now: NOW,
    });
    expect(s.room).toEqual({ scene: SCENE.id, vibe: { bpm: 70 } });
    expect(s.board!.map((x) => x.id)).toEqual(["vibe", "a", "today"]);
    expect(s.roughDay).toBe(TODAY);
    expect(
      writeSnapshot({ scene: SCENE.id, program: "", hand: {}, stickies: [], roughDay: "2026-12-11", today: TODAY, now: NOW }).roughDay,
    ).toBeUndefined();
  });

  it("writes a live room as its program, without its stickies (the Board travels on its own)", () => {
    const s = writeSnapshot({ scene: null, program: SCENE.program, hand: {}, stickies: [], roughDay: null, today: TODAY, now: NOW });
    const program = (s.room as { program: string }).program;
    expect(program).not.toMatch(/=\s*(Sticky|Timer|Countdown)\(/);
    expect(program).toMatch(/board = Board\(\[\]\)/);
    expect(readableProgram(program)).toBe(true);
    expect(s.room).not.toHaveProperty("vibe");
  });

  it("a Room link carries the room only", () => {
    expect(writeRoomLink({ scene: SCENE.id, program: "", hand: {} })).toEqual({ v: 1, room: { scene: SCENE.id } });
  });

  it("stops running timers, keeping their time left; a finished one arrives reset", () => {
    const running = makeSticky({ id: "t", kind: "timer", timer: startTimer(makeTimer(25), NOW - 5 * 60_000) });
    const over = makeSticky({ id: "o", kind: "timer", timer: startTimer(makeTimer(5), NOW - 10 * 60_000) });
    const [t, o] = stopTimers([running, over], NOW);
    expect(t!.timer).toMatchObject({ endsAt: null, leftMs: 20 * 60_000 });
    expect(o!.timer).toMatchObject({ endsAt: null, leftMs: null, done: false, endedAt: null, minutes: 5 });
  });
});

describe("a Snapshot round-trips through a setup link", () => {
  it("the whole Board and the room come back as written", async () => {
    const snap = writeSnapshot({
      scene: SCENE.id,
      program: SCENE.program,
      hand: { bpm: 70 },
      stickies: board(),
      roughDay: TODAY,
      today: TODAY,
      now: NOW,
    });
    const r = await roundTrip(snap);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.opened.room).toEqual({ kind: "scene", id: SCENE.id });
    expect(r.opened.vibe).toEqual({ bpm: 70 });
    expect(r.opened.board).toEqual(snap.board);
    expect(r.opened.roughDay).toBe(true);
    expect(r.opened).toMatchObject({ fellBack: false, newer: false, roomOnly: false, planDropped: false });
  });

  it("a live room's program comes back", async () => {
    const snap = writeSnapshot({
      scene: null,
      program: SCENE.program,
      hand: {},
      stickies: [makeVibe()],
      roughDay: null,
      today: TODAY,
      now: NOW,
    });
    const r = await roundTrip(snap);
    expect(r.ok && r.opened.room).toEqual({ kind: "program", program: (snap.room as { program: string }).program });
  });

  it("the link is a plain #s= fragment, and a readable #snapshot= one reads the same", async () => {
    const snap = writeRoomLink({ scene: SCENE.id, program: "", hand: {} });
    const link = await linkFor("https://cozytopia.app/#old", snap);
    expect(link).toMatch(/^https:\/\/cozytopia\.app\/#s=[A-Za-z0-9_-]+$/);
    expect(hasSnapshot(new URL(link).hash)).toBe(true);
    const readable = await readFragment(`#snapshot=${encodeURIComponent(JSON.stringify(snap))}`);
    expect(readable).toEqual(snap);
    expect(await readFragment(`#s=${await encodeSnapshot(snap)}`)).toEqual(snap);
  });

  it("a Room link keeps where the room was panned to, apart from its settings", async () => {
    const r = await roundTrip(writeRoomLink({ scene: SCENE.id, program: "", hand: {}, look: 0.72 }));
    expect(r.ok && r.opened).toMatchObject({ look: 0.72, vibe: {} });
  });

  it("an early Room link's pan, sent inside its settings, still opens there", () => {
    const r = readSnapshot({ v: 1, room: { scene: SCENE.id, vibe: { look: 0.6, bpm: 70 } } }, OPTS);
    expect(r.ok && r.opened).toMatchObject({ look: 0.6, vibe: { bpm: 70 } });
  });

  it("a Room link opens the room and leaves the Board alone", async () => {
    const r = await roundTrip(writeRoomLink({ scene: SCENE.id, program: "", hand: {} }));
    expect(r.ok && r.opened).toMatchObject({ roomOnly: true, room: { kind: "scene", id: SCENE.id } });
    expect(r.ok && r.opened.board).toBeUndefined();
  });
});

describe("an agent's mistakes", () => {
  it("a board that can't be read gives a readable System beside it its turn", () => {
    const r = readSnapshot({ v: 1, board: [{ text: 1 }, "x"], system: 'root = System([dump])\ndump = Capture(["a"])' }, OPTS);
    expect(r.ok && r.opened).toMatchObject({ planDropped: false, roomOnly: false });
    expect(r.ok && r.opened.system?.plan.map((p) => p.kind)).toEqual(["capture"]);
  });

  it("a board whose every sticky is unreadable leaves the Board alone, rather than wiping it", () => {
    const r = readSnapshot({ v: 1, room: { scene: SCENE.id }, board: [{ text: 1 }, "x"] }, OPTS);
    expect(r.ok && r.opened).toMatchObject({ planDropped: true, roomOnly: true });
    expect(r.ok && r.opened.board).toBeUndefined();
  });

  it("reads a System inside a fence with a hyphenated tag, as the Planning pad does", () => {
    expect(readSystem('```openui-lang\nroot = System([dump])\ndump = Capture(["a"])\n```').map((p) => p.kind)).toEqual(["capture"]);
  });
});

describe("a minimal Snapshot an agent writes", () => {
  const system = `root = System([today, essay, dump])
today = Today([Step("Bio lab: results table", 20), Step("Read ch. 7", 15)], [], "Just the table", "", "")
essay = Deadline("History essay", "2026-12-18", "2026-12-16")
dump = Capture(["buy index cards"])`;

  it("a room and a System of Primitives land as a plan, at the Shared level by default", async () => {
    const raw = await readFragment(`#snapshot=${encodeURIComponent(JSON.stringify({ v: 1, room: { scene: SCENE.id }, system }))}`);
    const r = readSnapshot(raw, OPTS);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.opened.system?.level).toBe("Shared");
    expect(r.opened.system?.plan.map((p) => p.kind)).toEqual(["today", "deadline", "capture"]);
    expect(r.opened.board).toBeUndefined();
  });

  it("reads a bare System, or a named one with no root, and takes the level given", () => {
    const bare = system.replace("root = System", "System");
    expect(readSystem(bare.split("\n")[0]!.replace(/\[.*\]/, '[Capture(["a"])]')).map((p) => p.kind)).toEqual(["capture"]);
    expect(readSystem(system.replace("root = System", "plan = System")).length).toBe(3);
    const r = readSnapshot({ v: 1, room: { scene: SCENE.id }, system, level: "Owned" }, OPTS);
    expect(r.ok && r.opened.system?.level).toBe("Owned");
  });

  it("a prompt opens as Live generation; no room at all opens the default scene without complaint", () => {
    expect(readSnapshot({ v: 1, room: { prompt: "  a rainy attic  " } }, OPTS)).toMatchObject({
      ok: true,
      opened: { room: { kind: "prompt", prompt: "a rainy attic" } },
    });
    expect(readSnapshot({ v: 1, system }, OPTS)).toMatchObject({
      ok: true,
      opened: { room: { kind: "scene", id: OPTS.defaultScene }, fellBack: false },
    });
  });

  it("if both a board and a System come, the board wins", () => {
    const r = readSnapshot({ v: 1, room: { scene: SCENE.id }, board: [makeSticky({ id: "x" })], system }, OPTS);
    expect(r.ok && r.opened.board?.map((s) => s.id)).toEqual(["vibe", "x"]);
    expect(r.ok && r.opened.system).toBeUndefined();
  });

  it("Rough day comes along only for today", () => {
    expect(readSnapshot({ v: 1, system, roughDay: TODAY }, OPTS)).toMatchObject({ opened: { roughDay: true } });
    expect(readSnapshot({ v: 1, system, roughDay: true }, OPTS)).toMatchObject({ opened: { roughDay: true } });
    expect(readSnapshot({ v: 1, system, roughDay: "2026-12-01" }, OPTS)).toMatchObject({ opened: { roughDay: false } });
    expect(readSnapshot({ v: 1, room: { scene: SCENE.id }, roughDay: TODAY }, OPTS)).toMatchObject({ opened: { roughDay: false } });
  });
});

describe("versions", () => {
  it("a version is required", () => {
    expect(readSnapshot({ room: { scene: SCENE.id } }, OPTS).ok).toBe(false);
    expect(readSnapshot({ v: "1", room: { scene: SCENE.id } }, OPTS).ok).toBe(false);
    expect(readSnapshot({ v: 0, room: { scene: SCENE.id } }, OPTS).ok).toBe(false);
  });

  it("a newer version opens its room only, and says so", () => {
    const r = readSnapshot({ v: 7, room: { scene: SCENE.id }, board: [makeSticky()], hologram: true }, OPTS);
    expect(r.ok && r.opened).toMatchObject({ newer: true, roomOnly: true, room: { kind: "scene", id: SCENE.id } });
    expect(r.ok && r.opened.board).toBeUndefined();
    expect(readSnapshot({ v: 7, board: [] }, OPTS).ok).toBe(false);
  });

  it("unknown fields are ignored", () => {
    expect(readSnapshot({ v: 1, room: { scene: SCENE.id, colour: "red" }, extra: 1 }, OPTS).ok).toBe(true);
  });
});

describe("hostile or broken input", () => {
  it("anything that isn't a Snapshot is refused", async () => {
    for (const raw of [null, 1, "x", [], [1]]) expect(readSnapshot(raw, OPTS).ok).toBe(false);
    expect(await readFragment("#s=not*base64")).toBeNull();
    expect(await readFragment("#s=AAAA")).toBeNull();
    expect(await readFragment("#snapshot=%E0%A4%A")).toBeNull();
    expect(await readFragment("#snapshot={nope")).toBeNull();
    expect(await readFragment("#room=kyiv")).toBeNull();
  });

  it("an unknown scene id, a bare Still id or an unparseable program falls back to the default scene, and says so", () => {
    for (const room of [{ scene: "atlantis" }, { still: "kyiv-podil" }, { program: "root = Hacker(1)" }, { program: "hello" }, 5]) {
      const r = readSnapshot({ v: 1, room }, OPTS);
      expect(r.ok && r.opened).toMatchObject({ room: { kind: "scene", id: OPTS.defaultScene }, fellBack: true });
    }
  });

  it("an over-long program or prompt is not trusted", () => {
    const long = SCENE.program + "\n" + "// x".repeat(6000);
    expect(readSnapshot({ v: 1, room: { program: long } }, OPTS)).toMatchObject({ opened: { fellBack: true } });
    const r = readSnapshot({ v: 1, room: { prompt: "a".repeat(5000) } }, OPTS);
    expect(r.ok && r.opened.room.kind === "prompt" && r.opened.room.prompt.length).toBe(2000);
  });

  it("stickies are sanitized and capped like the stored Board", () => {
    const evil = [
      { id: "x", kind: "study", text: "a".repeat(5000), x: -500, y: 1e9, w: 99999, color: "<script>", rotation: "spin" },
      { id: "", text: "no id" },
      { id: "x", text: "duplicate" },
      ...Array.from({ length: 80 }, (_, i) => ({ id: `n${i}`, text: "hi" })),
      "not a sticky",
    ];
    const r = readSnapshot({ v: 1, board: evil }, OPTS);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const b = r.opened.board!;
    expect(b.length).toBeLessThanOrEqual(51);
    const x = b.find((s) => s.id === "x")!;
    expect(x).toMatchObject({ x: 0, y: 95, w: 960, color: "butter", rotation: 0 });
    expect(x.text.length).toBe(2000);
    expect(b.filter((s) => s.kind === "vibe")).toHaveLength(1);
  });

  it("a System that reads as nothing leaves the Board alone, and says so", () => {
    for (const system of ["", "rm -rf /", "root = Hacker()", 'System([Nope("x")])']) {
      expect(readSnapshot({ v: 1, room: { scene: SCENE.id }, system }, OPTS)).toMatchObject({
        opened: { roomOnly: true, planDropped: true },
      });
    }
    expect(readSnapshot({ v: 1, board: "lots" }, OPTS)).toMatchObject({ opened: { roomOnly: true, planDropped: true } });
  });

  it("a level that isn't one is Shared", () => {
    const r = readSnapshot({ v: 1, system: 'root = System([Capture(["a"])])', level: "Admin" }, OPTS);
    expect(r.ok && r.opened.system?.level).toBe("Shared");
  });

  it("refuses a compressed link that inflates past the budget", async () => {
    const huge = { v: 1, board: [], pad: "a".repeat(2_000_000) };
    expect(await readFragment(`#s=${await encodeSnapshot(huge as Snapshot)}`)).toBeNull();
  });

  it("roomOnly drops a scene's stickies from a program, and keeps the rest", () => {
    expect(roomOnly('root = Room("x", scene, track, board)\nboard = Board([a])\na = Sticky("hi")')).toBe(
      'root = Room("x", scene, track, board)\nboard = Board([])',
    );
  });
});

describe("Liked Songs in a Snapshot", () => {
  const std = getStandard("autumn-leaves")!;
  const sheet = {
    standard: std.id,
    hook: { degrees: [5, 3, 2, 1], durations: [1, 1, 2, 4] },
    tempo: 80,
    swingStyle: "16th" as const,
    swing: 0.6,
    bounce: 2,
    title: "Steam on the Glass",
  };
  const kept = () => {
    const p = recolourSong(planSong(std, sheet, 1234, 0.3, 0.4), 0.9);
    return likedFrom(songRecord(p), NOW)!;
  };

  it("travel through a link and back, and still play the same Song", async () => {
    const l = kept();
    const s = writeSnapshot({
      scene: SCENE.id,
      program: "",
      hand: {},
      stickies: board(),
      roughDay: null,
      today: TODAY,
      now: NOW,
      liked: [l],
    });
    const r = await roundTrip(s);
    expect(r.ok).toBe(true);
    const back = r.ok ? r.opened.liked! : [];
    expect(back).toEqual([l]);
    const a = replaySong(std, l);
    const b = replaySong(std, back[0]!);
    expect(b.sections).toEqual(a.sections);
    expect(b.vamps).toEqual(a.vamps);
  });

  it("keep the bars pinned, through a link and through storage", async () => {
    const base = recolourSong(planSong(std, sheet, 1234, 0.3, 0.4), 0.9);
    const swap = base.written.flatMap((bars, v) => bars.map((_, b) => ({ v, b, o: barOptions(base, v, b)[2] }))).find((x) => x.o)!;
    const p = pinBar(pinBar(base, swap.v, swap.b, swap.o!.kind), 0, 0, "written");
    expect(Object.keys(p.pins)).toHaveLength(2);
    const l = likedFrom(songRecord(p), NOW)!;
    expect(l.pins).toEqual(p.pins);
    const r = await roundTrip(
      writeSnapshot({ scene: SCENE.id, program: "", hand: {}, stickies: board(), roughDay: null, today: TODAY, now: NOW, liked: [l] }),
    );
    const back = r.ok ? r.opened.liked! : [];
    expect(back).toEqual([l]);
    expect(replaySong(std, back[0]!).vamps).toEqual(p.vamps);
    // Kept the way the Room keeps them, and read back the way it reads them.
    const m = new Map<string, string>();
    const storage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    saveLiked([l, { ...l, seed: 99, pins: "lots" } as unknown as LikedSong], storage);
    const stored = loadLiked(storage);
    expect(stored[0]).toEqual(l);
    // Unreadable pins are dropped, never the Song.
    expect(stored[1]?.pins).toBeUndefined();
  });

  it("an older Snapshot without them still opens, with none", async () => {
    const s = writeSnapshot({ scene: SCENE.id, program: "", hand: {}, stickies: board(), roughDay: null, today: TODAY, now: NOW });
    expect(s).not.toHaveProperty("liked");
    const r = await roundTrip(s);
    expect(r.ok && r.opened.liked).toBeUndefined();
    expect(r.ok && r.opened.board?.length).toBe(3);
  });

  it("drops a Liked Song it can't play, and keeps the rest", () => {
    const good = likedForSnapshot(kept());
    const r = readSnapshot(
      {
        v: 1,
        room: { scene: SCENE.id },
        board: board(),
        liked: [good, { ...good, sheet: { ...good.sheet, standard: "nope" } }, { ...good, seed: -1 }, "♥"],
      },
      OPTS,
    );
    expect(r.ok && r.opened.liked?.map((l) => l.id)).toEqual(["autumn-leaves:1234"]);
    expect(readSnapshot({ v: 1, room: { scene: SCENE.id }, liked: "lots" }, OPTS).ok).toBe(true);
  });

  it("never come with a Room link, even one that carries them", async () => {
    const liked = [likedForSnapshot(kept())];
    const plain = readSnapshot({ v: 1, room: { scene: SCENE.id }, liked }, OPTS);
    expect(plain).toMatchObject({ ok: true, opened: { roomOnly: true } });
    expect(plain.ok && plain.opened.liked).toBeUndefined();
    const r = await roundTrip({ ...writeRoomLink({ scene: SCENE.id, program: "", hand: {} }), liked });
    expect(r.ok && r.opened.liked).toBeUndefined();
  });

  it("merge into this browser's, each Song once", () => {
    const l = kept();
    expect(mergeLiked([l], [l, { ...l, id: "x:1" }]).map((x) => x.id)).toEqual([l.id, "x:1"]);
  });
});

describe("a Room link's stickies", () => {
  const ROOM = "scene:" + SCENE.id;
  const stamped = (): BoardSticky[] => [
    { ...makeVibe("rainy tokyo"), room: ROOM },
    makeSticky({ id: "greet", text: "Merry Christmas, John!", room: ROOM }),
    makeSticky({ id: "elsewhere", text: "from another room", room: "g-other" }),
    makeSticky({ id: "loose", text: "written in the lobby" }),
    makeSticky({ id: "plan", text: "## Today", plan: { part: "today" }, room: ROOM }),
    makeSticky({ id: "sample", text: "scene sample", temporary: true, room: ROOM }),
    makeSticky({ id: "t", kind: "timer", timer: startTimer(makeTimer(25), NOW - 60_000), room: ROOM }),
  ];

  it("carry the stickies of the Room on screen, as edited, without their stamp", () => {
    const snap = writeRoomLink({ scene: SCENE.id, program: "", hand: {}, stickies: stamped(), roomKey: ROOM, now: NOW });
    expect(snap.stickies!.map((s) => s.id)).toEqual(["greet", "t"]);
    expect(snap.stickies![0]).not.toHaveProperty("room");
    expect(snap.stickies![1]!.timer).toMatchObject({ endsAt: null, leftMs: 24 * 60_000 });
  });

  it("are left out when no Room is on screen, or none of its stickies are there", () => {
    expect(writeRoomLink({ scene: SCENE.id, program: "", hand: {}, stickies: stamped(), roomKey: null })).toEqual({
      v: 1,
      room: { scene: SCENE.id },
    });
    expect(writeRoomLink({ scene: SCENE.id, program: "", hand: {}, stickies: stamped(), roomKey: "g-empty" })).toEqual({
      v: 1,
      room: { scene: SCENE.id },
    });
  });

  it("open as stickies to add, while the Board is left alone", async () => {
    const r = await roundTrip(writeRoomLink({ scene: SCENE.id, program: "", hand: {}, stickies: stamped(), roomKey: ROOM, now: NOW }));
    expect(r.ok && r.opened).toMatchObject({ roomOnly: true, planDropped: false, room: { kind: "scene", id: SCENE.id } });
    expect(r.ok && r.opened.board).toBeUndefined();
    expect(r.ok && r.opened.stickies!.map((s) => [s.id, s.text])).toEqual([
      ["greet", "Merry Christmas, John!"],
      ["t", ""],
    ]);
  });

  it("are offered to the sender with the Room's own first and ticked, the rest unticked, never the Vibe, a System's or a temporary one", () => {
    expect(cardChoices(stamped(), ROOM).map((c) => [c.sticky.id, c.ticked])).toEqual([
      ["greet", true],
      ["t", true],
      ["elsewhere", false],
      ["loose", false],
    ]);
    expect(cardChoices(stamped(), null).every((c) => !c.ticked)).toBe(true);
  });

  it("carry exactly the ones the sender ticked, from this Room or not", () => {
    const pick = (chosen: string[]) =>
      writeRoomLink({ scene: SCENE.id, program: "", hand: {}, stickies: stamped(), roomKey: ROOM, chosen, now: NOW });
    expect(pick(["loose", "greet"]).stickies!.map((s) => s.id)).toEqual(["greet", "loose"]);
    expect(pick(["elsewhere"]).stickies![0]).not.toHaveProperty("room");
    expect(pick([])).toEqual({ v: 1, room: { scene: SCENE.id } });
    expect(pick(["plan", "sample", "vibe"])).toEqual({ v: 1, room: { scene: SCENE.id } });
  });

  it("open the scene without its own samples, so the friend gets exactly what was ticked", async () => {
    const opened = async (snap: Snapshot) => {
      const r = await roundTrip(snap);
      return r.ok ? r.opened : null;
    };
    const room = { scene: SCENE.id, program: "", hand: {} };
    expect(withoutSceneSamples((await opened(writeRoomLink({ ...room, stickies: stamped(), roomKey: ROOM, now: NOW })))!)).toBe(true);
    expect(withoutSceneSamples((await opened(writeRoomLink(room)))!)).toBe(false);
    expect(withoutSceneSamples((await opened(writeRoomLink({ ...room, stickies: stamped(), roomKey: ROOM, chosen: [] })))!)).toBe(false);
    expect(
      withoutSceneSamples((await opened(writeSnapshot({ ...room, stickies: board(), roughDay: null, today: TODAY, now: NOW })))!),
    ).toBe(true);
  });

  it("drop a Vibe, a System's, an unreadable or repeated sticky, and any stamp", () => {
    const raw = {
      v: 1,
      room: { scene: SCENE.id },
      stickies: [
        makeVibe(),
        makeSticky({ id: "p", plan: { part: "today" } }),
        "junk",
        { id: "" },
        { ...makeSticky({ id: "x", text: "one" }), room: "g-1" },
        makeSticky({ id: "x", text: "two" }),
      ],
    };
    const r = readSnapshot(raw, OPTS);
    expect(r.ok && r.opened.stickies).toEqual([expect.objectContaining({ id: "x", text: "one" })]);
    expect(r.ok && r.opened.stickies![0]).not.toHaveProperty("room");
    expect(readSnapshot({ ...raw, stickies: "lots" }, OPTS)).toMatchObject({ ok: true, opened: { roomOnly: true, planDropped: false } });
  });

  it("are ignored next to a board, which replaces the Board as before", () => {
    const r = readSnapshot({ v: 1, room: { scene: SCENE.id }, board: board(), stickies: [makeSticky({ id: "greet" })] }, OPTS);
    expect(r.ok && r.opened.stickies).toBeUndefined();
    expect(r.ok && r.opened.board).toBeDefined();
  });
});
