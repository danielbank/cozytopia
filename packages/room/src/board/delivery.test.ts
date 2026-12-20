import { afterEach, describe, expect, it } from "vitest";
import { glassMapFromAlpha, glassOverlap, setGlass } from "../glass";
import { ROOM_KEY, loadRoom, saveRoom } from "../session";
import { boardContext, completeStatements, createDelivery, isDelivered, ledgerKey, placementPenalty } from "./delivery";
import { DEFAULT_W, MAX_STICKIES, freeSpot, makeSticky, makeVibe, parseBoard, serializeBoard, stickyLabel } from "./model";
import { createBoardStore } from "./store";

const VP = { w: 1440, h: 900 };

function setup(initial = [makeVibe()]) {
  const board = createBoardStore(initial);
  const d = createDelivery(board, () => VP);
  return { board, d };
}

const study = (board: ReturnType<typeof createBoardStore>) => board.getState().stickies.filter((s) => s.kind === "study");

afterEach(() => setGlass(null));

describe("completeStatements", () => {
  const text = 'root = Room("x", s, t, b)\nplan = Sticky("## To';
  it("counts a statement complete once another line follows it", () => {
    expect([...completeStatements(text, true)]).toEqual(["root"]);
  });
  it("counts everything complete when the stream is done", () => {
    expect([...completeStatements(text, false)]).toEqual(["root", "plan"]);
  });
});

describe("delivering stickies", () => {
  it("lands a finished sticky at its reserved spot, owned by the store", () => {
    const { board, d } = setup();
    d.startGeneration({ id: "g1", temporary: false });
    const spot = d.reserve("plan")!;
    const id = d.deliverSticky("plan", { text: "## Tonight\n- [ ] read", color: "mint" });
    const s = study(board)[0]!;
    expect(id).toBe(spot.id);
    expect(s).toMatchObject({
      id: spot.id,
      x: spot.x,
      y: spot.y,
      rotation: spot.rotation,
      origin: "model",
      color: "mint",
      text: "## Tonight\n- [ ] read",
    });
    expect(s.temporary).toBeUndefined();
    expect(board.getState().fitting).toContain(s.id);
    expect(d.store.getState().reservations).toEqual({});
  });

  it("catches up a sticky that landed with lagging text, within the same stream", () => {
    // The renderer can hand a finished statement its props a render late.
    const { board, d } = setup();
    d.startGeneration({ id: "g1", temporary: false });
    const id = d.deliverSticky("plan", { text: "## Reading tonight\n- [", color: "butter" })!;
    expect(d.deliverSticky("plan", { text: "## Reading tonight\n- [x] Chapter 4", color: "butter" })).toBe(id);
    expect(study(board)).toHaveLength(1);
    expect(study(board)[0]).toMatchObject({ id, text: "## Reading tonight\n- [x] Chapter 4" });
  });

  it("doesn't catch up a sticky you've already edited", () => {
    const { board, d } = setup();
    d.startGeneration({ id: "g1", temporary: false });
    const id = d.deliverSticky("plan", { text: "## To", color: "butter" })!;
    board.getState().update(id, { text: "mine now" });
    expect(d.deliverSticky("plan", { text: "## Tonight", color: "butter" })).toBeNull();
    expect(study(board)[0]).toMatchObject({ id, text: "mine now" });
    expect(isDelivered(d.store.getState(), "plan", { text: "## Tonight", color: "butter" })).toBe(true);
  });

  it("never delivers the same statement twice (ledger)", () => {
    const { board, d } = setup();
    d.startGeneration({ id: "g1", temporary: false });
    d.deliverSticky("plan", { text: "a" });
    expect(d.deliverSticky("plan", { text: "a" })).toBeNull();
    expect(study(board)).toHaveLength(1);
  });

  it("restores a saved room's ledger, so re-opening it delivers nothing", () => {
    const { board, d } = setup();
    board.getState().add({ id: "s-keep", text: "keep me" });
    d.startGeneration({ id: "g1", temporary: false }, [ledgerKey("g1", "plan"), ledgerKey("g1", "rm")]);
    expect(d.deliverSticky("plan", { text: "a" })).toBeNull();
    expect(d.deliverRemove("rm", ["s-keep"])).toEqual([]);
    expect(study(board).map((s) => s.id)).toEqual(["s-keep"]);
  });

  it("rewrites a known sticky in place with `replaces`", () => {
    const mine = makeSticky({ id: "s-mine", text: "- [ ] read", color: "butter", x: 61, y: 33, w: 300, rotation: 12 });
    const { board, d } = setup([makeVibe(), mine]);
    d.startGeneration({ id: "g1", temporary: false });
    d.deliverSticky("plan", { text: "- [x] read", color: "sky", replaces: "s-mine" });
    expect(study(board)).toHaveLength(1);
    expect(study(board)[0]).toMatchObject({ id: "s-mine", text: "- [x] read", color: "sky", x: 61, y: 33, w: 300, rotation: 12 });
  });

  it("delivers an unknown `replaces` id as a new sticky", () => {
    const { board, d } = setup();
    d.startGeneration({ id: "g1", temporary: false });
    d.deliverSticky("plan", { text: "hello", replaces: "s-gone" });
    expect(study(board)).toHaveLength(1);
    expect(study(board)[0]!.id).not.toBe("s-gone");
  });

  it("never rewrites the Vibe sticky: `replaces` aimed at it posts a new sticky", () => {
    const { board, d } = setup([makeVibe("my request")]);
    d.startGeneration({ id: "g1", temporary: false });
    d.deliverSticky("x", { text: "sneaky", replaces: "vibe" });
    expect(board.getState().stickies.filter((s) => s.kind === "vibe")).toEqual([expect.objectContaining({ text: "my request" })]);
    expect(study(board).map((s) => s.text)).toEqual(["sneaky"]);
  });

  it("doesn't land a sticky on a full board, and says so", () => {
    const list = [makeVibe(), ...Array.from({ length: MAX_STICKIES - 1 }, (_, i) => makeSticky({ id: `s${i}`, text: "x" }))];
    const { board, d } = setup(list);
    d.startGeneration({ id: "g1", temporary: false });
    expect(d.deliverSticky("plan", { text: "one more" })).toBeNull();
    expect(board.getState().stickies).toHaveLength(MAX_STICKIES);
    expect(board.getState().notice?.msg).toMatch(/full/);
  });
});

describe("Remove", () => {
  const three = () => [
    makeVibe("my request"),
    makeSticky({ id: "a", text: "A" }),
    makeSticky({ id: "b", text: "B" }),
    makeSticky({ id: "c", text: "C" }),
  ];

  it("removes the listed stickies, skipping the Vibe sticky and unknown ids, with one Undo", () => {
    const { board, d } = setup(three());
    d.startGeneration({ id: "g1", temporary: false });
    expect(d.deliverRemove("rm", ["a", "c", "vibe", "nope"])).toEqual(["a", "c"]);
    expect(board.getState().stickies.map((s) => s.id)).toEqual(["vibe", "b"]);
    expect(board.getState().notice?.msg).toBe("The AI removed 2 stickies.");
    board.getState().notice!.undo!();
    expect(board.getState().stickies.map((s) => s.id)).toEqual(["vibe", "a", "b", "c"]);
  });

  it("clears the board: every study sticky goes, the Vibe sticky stays", () => {
    const { board, d } = setup(three());
    d.startGeneration({ id: "g1", temporary: false });
    d.deliverRemove("clear", ["a", "b", "c"]);
    expect(board.getState().stickies.map((s) => s.id)).toEqual(["vibe"]);
  });

  it("does nothing (and no notice) when no id matches, and only once per statement", () => {
    const { board, d } = setup(three());
    d.startGeneration({ id: "g1", temporary: false });
    expect(d.deliverRemove("rm", ["nope", "vibe"])).toEqual([]);
    expect(board.getState().notice).toBeNull();
    expect(d.deliverRemove("rm", ["a"])).toEqual([]); // ledger: already delivered
    expect(study(board)).toHaveLength(3);
  });
});

describe("temporary stickies from Recorded streams", () => {
  it("aren't saved, are swept by the next room, and become permanent when edited", () => {
    const { board, d } = setup();
    d.startGeneration({ id: "rec", temporary: true });
    const a = d.deliverSticky("a", { text: "untouched" })!;
    const b = d.deliverSticky("b", { text: "edited" })!;
    expect(study(board).every((s) => s.temporary)).toBe(true);
    expect(parseBoard(serializeBoard(board.getState().stickies))!.filter((s) => s.kind === "study")).toHaveLength(0);

    board.getState().toggleTask(b, 0); // any user change counts as an edit
    board.getState().update(b, { text: "- [ ] mine now" });
    d.startGeneration({ id: "next", temporary: false });
    expect(study(board).map((s) => s.id)).toEqual([b]);
    expect(board.getState().stickies.some((s) => s.id === a)).toBe(false);
    expect(parseBoard(serializeBoard(board.getState().stickies))!.some((s) => s.id === b)).toBe(true);
  });

  it("are left out of the board summary the model sees", () => {
    const { board, d } = setup();
    d.startGeneration({ id: "rec", temporary: true });
    d.deliverSticky("a", { text: "scene sticky" });
    board.getState().add({ id: "s-mine", text: "## My list\n- [ ] x", color: "mint" });
    const ctx = boardContext(board.getState().stickies);
    expect(ctx).toContain('s-mine (mint): "## My list\\n- [ ] x"');
    expect(ctx).not.toContain("scene sticky");
  });
});

describe("quick-scene stickies", () => {
  it("land with the scene's own ids", () => {
    const { board, d } = setup();
    d.startGeneration({ id: "rec", temporary: true, scene: "paris-opera" });
    expect(d.deliverSticky("french", { text: "## French words" })).toBe("scene:paris-opera:french");
    expect(d.deliverTimer("focus", { minutes: 25 })).toBe("scene:paris-opera:focus");
    expect(study(board).map((s) => s.id)).toEqual(["scene:paris-opera:french"]);
  });

  it("don't land twice when you come back to the same scene", () => {
    const { board, d } = setup();
    d.startGeneration({ id: "rec1", temporary: true, scene: "paris-opera" });
    const id = d.deliverSticky("reading", { text: "- [ ] Chapter 5" })!;
    d.deliverTimer("focus", { minutes: 25 });
    board.getState().toggleTask(id, 0); // yours now: kept through the replay
    d.startGeneration({ id: "rec2", temporary: true, scene: "paris-opera" });
    expect(d.deliverSticky("reading", { text: "- [ ] Chapter 5" })).toBeNull();
    d.deliverTimer("focus", { minutes: 25 }); // the untouched timer was swept, so it lands again
    const ids = board
      .getState()
      .stickies.filter((s) => s.kind !== "vibe")
      .map((s) => s.id);
    expect(ids).toEqual(["scene:paris-opera:reading", "scene:paris-opera:focus"]);
    expect(study(board)[0]!.text).toBe("- [x] Chapter 5");
  });

  it("put away another scene's stickies, even ones you've touched, with an Undo", () => {
    const { board, d } = setup();
    board.getState().add({ id: "s-mine", text: "my own", color: "mint" });
    d.startGeneration({ id: "rec1", temporary: true, scene: "paris-opera" });
    const kept = d.deliverSticky("reading", { text: "- [ ] Chapter 5" })!;
    d.deliverSticky("french", { text: "words" });
    board.getState().toggleTask(kept, 0);
    d.startGeneration({ id: "rec2", temporary: true, scene: "sf-fog" });
    d.deliverSticky("plan", { text: "## This afternoon" });
    expect(study(board).map((s) => s.id)).toEqual(["s-mine", "scene:sf-fog:plan"]);
    const notice = board.getState().notice!;
    expect(notice.msg).toMatch(/1 sticky/);
    notice.undo!();
    expect(study(board).map((s) => s.id)).toContain(kept);
  });

  it("are left alone by rooms that aren't quick scenes", () => {
    const { board, d } = setup();
    d.startGeneration({ id: "rec1", temporary: true, scene: "paris-opera" });
    const id = d.deliverSticky("reading", { text: "- [ ] Chapter 5" })!;
    board.getState().toggleTask(id, 0);
    d.startGeneration({ id: "live", temporary: false });
    expect(study(board).map((s) => s.id)).toEqual([id]);
  });
});

describe("placement", () => {
  it("keeps new stickies off the window glass", () => {
    // Glass covers the left half of a 1600×1000 image.
    const g = glassMapFromAlpha((x) => (x < 800 ? 1 : 0), 1600, 1000);
    expect(glassOverlap(g, { x: 10, y: 20, w: 10, h: 10 }, 1600, 1000)).toBeCloseTo(100);
    expect(glassOverlap(g, { x: 60, y: 20, w: 10, h: 10 }, 1600, 1000)).toBe(0);
    const spot = freeSpot([], 1600, 1000, { avoid: (r) => glassOverlap(g, r, 1600, 1000) });
    expect(spot.x).toBeGreaterThanOrEqual(50);
  });

  it("reserves distinct spots for stickies streaming at once", () => {
    const { d } = setup();
    d.startGeneration({ id: "g1", temporary: false });
    const a = d.reserve("a")!,
      b = d.reserve("b")!;
    expect(d.reserve("a")).toEqual(a);
    const wPct = (DEFAULT_W / VP.w) * 100;
    expect(Math.abs(a.x - b.x) >= wPct || a.y !== b.y).toBe(true);
  });
});

describe("saved room", () => {
  const mem = () => {
    const data: Record<string, string> = {};
    return { data, getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => void (data[k] = v) };
  };

  it("round-trips, keeping only its own generation's ledger", () => {
    const st = mem();
    expect(
      saveRoom({ title: "t", prompt: "p", program: "root = Room()", generation: "g1", delivered: ["g1:a", "g0:b"], vibe: null }, st),
    ).toBe(true);
    const r = loadRoom(st)!;
    expect(r).toMatchObject({ title: "t", program: "root = Room()", generation: "g1", delivered: ["g1:a"], vibe: null });
  });

  it("ignores junk", () => {
    const st = mem();
    st.setItem(ROOM_KEY, "{not json");
    expect(loadRoom(st)).toBeNull();
    st.setItem(ROOM_KEY, JSON.stringify({ v: 1, program: "", generation: "g" }));
    expect(loadRoom(st)).toBeNull();
  });
});

describe("delivering during a Patch (the room's program is re-rendered with edits)", () => {
  it("re-delivering an unchanged statement does nothing", () => {
    const { board, d } = setup();
    d.startGeneration({ id: "g1", temporary: false });
    d.deliverSticky("plan", { text: "## Tonight", color: "mint" });
    d.continueGeneration();
    expect(d.deliverSticky("plan", { text: "## Tonight", color: "mint" })).toBeNull();
    expect(study(board)).toHaveLength(1);
  });

  it("a rewritten statement updates the sticky it delivered, in place", () => {
    const { board, d } = setup();
    d.startGeneration({ id: "g1", temporary: false });
    const id = d.deliverSticky("plan", { text: "## Tonight\n- [ ] read", color: "mint" })!;
    board.getState().update(id, { x: 61, y: 33 }); // the user moved it
    d.continueGeneration();
    expect(d.deliverSticky("plan", { text: "## Tonight\n- [x] read", color: "mint" })).toBe(id);
    expect(study(board)).toHaveLength(1);
    expect(study(board)[0]).toMatchObject({ id, text: "## Tonight\n- [x] read", x: 61, y: 33 });
  });

  it("knows which statements still need delivering", () => {
    const { d } = setup();
    d.startGeneration({ id: "g1", temporary: false });
    d.deliverSticky("plan", { text: "a", color: "mint" });
    d.continueGeneration();
    const s = d.store.getState();
    expect(isDelivered(s, "plan", { text: "a", color: "mint" })).toBe(true);
    expect(isDelivered(s, "plan", { text: "b", color: "mint" })).toBe(false);
    expect(isDelivered(s, "other", { text: "a" })).toBe(false);
  });

  it("a Patch over a recorded scene delivers permanent stickies, keeps the scene's, and sweeps nothing", () => {
    const { board, d } = setup();
    d.startGeneration({ id: "g1", temporary: true });
    d.deliverSticky("plan", { text: "scene note", color: "mint" });
    d.continueGeneration();
    d.deliverSticky("tip", { text: "Drink water", color: "sky" });
    const [scene, tip] = study(board);
    expect(scene!.text).toBe("scene note");
    expect(scene!.temporary).toBeUndefined(); // the room is yours now
    expect(tip!.text).toBe("Drink water");
    expect(tip!.temporary).toBeUndefined();
  });

  it("a rewrite of a sticky you deleted lands as a new one", () => {
    const { board, d } = setup();
    d.startGeneration({ id: "g1", temporary: false });
    const id = d.deliverSticky("plan", { text: "a", color: "mint" })!;
    board.getState().remove(id);
    d.continueGeneration();
    const again = d.deliverSticky("plan", { text: "b", color: "mint" });
    expect(again).not.toBe(id);
    expect(study(board).map((s) => s.text)).toEqual(["b"]);
  });

  it("an older saved room's ledger (no fingerprints) still counts as delivered", () => {
    const { board, d } = setup();
    d.startGeneration({ id: "g1", temporary: false }, [ledgerKey("g1", "plan")]);
    expect(isDelivered(d.store.getState(), "plan", { text: "anything" })).toBe(true);
    expect(d.deliverSticky("plan", { text: "anything" })).toBeNull();
    expect(study(board)).toHaveLength(0);
  });
});

describe("the delivery ledger across a reload", () => {
  it("restores what each statement said, so a Patch after 'Continue your room' can still rewrite a sticky", () => {
    const first = setup();
    first.d.startGeneration({ id: "g1", temporary: false });
    const id = first.d.deliverSticky("plan", { text: "- [ ] read", color: "mint" })!;
    const saved = first.d.ledgerInGeneration();

    // A reload: a fresh delivery channel over the same board.
    const d2 = createDelivery(first.board, () => VP);
    d2.startGeneration({ id: "g1", temporary: false }, saved.delivered, saved);
    d2.continueGeneration();
    expect(d2.deliverSticky("plan", { text: "- [x] read", color: "mint" })).toBe(id);
    expect(study(first.board).map((s) => s.text)).toEqual(["- [x] read"]);
  });

  it("a Patch over a recorded scene makes that scene's stickies yours", () => {
    const { board, d } = setup();
    d.startGeneration({ id: "rec", temporary: true });
    d.deliverSticky("plan", { text: "scene note" });
    d.continueGeneration();
    expect(study(board)[0]!.temporary).toBeUndefined();
  });
});

describe("hard keep-clear chrome", () => {
  // The one spot left on a crowded Board (every other spot has a pile of ten stickies), with small chrome on it.
  const open = freeSpot([], VP.w, VP.h);
  const tab = { x: open.x + 2, y: open.y + 2, w: 5, h: 5 };
  const crowd = [14, 36, 58, 25, 47].flatMap((y) =>
    [24, 40, 56, 72, 8, 32, 48, 64, 80]
      .filter((x) => !(x === open.x && y === open.y))
      .flatMap((x) => Array.from({ length: 10 }, () => ({ ...makeSticky(), x, y }))),
  );
  const hits = (s: { x: number; y: number }) =>
    s.x < tab.x + tab.w && s.x + (DEFAULT_W / VP.w) * 100 > tab.x && s.y < tab.y + tab.h && s.y + (200 / VP.h) * 100 > tab.y;

  it("ordinary chrome only costs extra, so a crowded Board still lands on it", () => {
    expect(hits(freeSpot(crowd, VP.w, VP.h, { avoid: placementPenalty(VP, [tab]) }))).toBe(true);
  });
  it("hard chrome is never covered while any other spot exists", () => {
    expect(hits(freeSpot(crowd, VP.w, VP.h, { avoid: placementPenalty(VP, [{ ...tab, hard: true }]) }))).toBe(false);
  });
});

describe("placementPenalty", () => {
  const vp = { w: 400, h: 800 };
  it("keeps stickies off the room's cup and lamp", () => {
    const avoid = placementPenalty(vp, [], [{ x: 100, y: 400, w: 40, h: 40 }]);
    expect(avoid({ x: 20, y: 45, w: 20, h: 10 })).toBeGreaterThan(0); // over the cup
    expect(avoid({ x: 60, y: 10, w: 20, h: 10 })).toBe(0); // well away
  });
});

describe("the Room on screen", () => {
  it("is a quick scene by its id and any other room by its generation, kept through a Patch", () => {
    const { board, d } = setup();
    d.startGeneration({ id: "rec", temporary: true, scene: "paris-opera" });
    expect(board.getState().room).toBe("scene:paris-opera");
    d.startGeneration({ id: "g1", temporary: false });
    expect(board.getState().room).toBe("g1");
    d.continueGeneration();
    expect(board.getState().room).toBe("g1");
    d.endGeneration();
    expect(board.getState().room).toBeNull();
  });

  it("stamps what lands in it and what's written there, not what was there before", () => {
    const { board, d } = setup([makeVibe(), makeSticky({ id: "old", text: "before" })]);
    d.startGeneration({ id: "g1", temporary: false });
    const delivered = d.deliverSticky("plan", { text: "from the room" })!;
    const timer = d.deliverTimer("focus", { minutes: 25 })!;
    const written = board.getState().add({ text: "Merry Christmas" });
    const room = (id: string) => board.getState().stickies.find((s) => s.id === id)?.room;
    expect([room(delivered), room(timer), written.ok && room(written.id), room("old")]).toEqual(["g1", "g1", "g1", undefined]);
    d.endGeneration();
    const lobby = board.getState().add({ text: "no room" });
    expect(lobby.ok && room(lobby.id)).toBeUndefined();
  });

  it("is where a Room link's stickies land, after the sweep", () => {
    const { board, d } = setup([makeVibe(), makeSticky({ id: "temp", temporary: true })]);
    d.startGeneration({ id: "rec", temporary: true, scene: "paris-opera" });
    board.getState().arrive([makeSticky({ id: "greet", text: "hi John", temporary: true })]);
    expect(study(board)).toEqual([expect.objectContaining({ id: "greet", room: "scene:paris-opera" })]);
    expect(study(board)[0]!.temporary).toBeUndefined();
  });

  it("gives a quick scene's sticky from a link its own id, so another scene doesn't put it away", () => {
    const { board, d } = setup();
    d.startGeneration({ id: "rec", temporary: true, scene: "paris-opera" });
    board.getState().arrive([makeSticky({ id: "scene:paris-opera:french", text: "## French words\n- joyeux Noël" })]);
    const [gift] = study(board);
    expect(gift!.id).not.toMatch(/^scene:/);
    d.startGeneration({ id: "rec2", temporary: true, scene: "kyiv-podil" });
    expect(study(board).map((s) => s.text)).toEqual(["## French words\n- joyeux Noël"]);
  });

  it('labels what a link brought "from a friend", through edits and a reload, and nothing else', () => {
    const { board, d } = setup();
    d.startGeneration({ id: "rec", temporary: true, scene: "paris-opera" });
    board.getState().arrive([makeSticky({ id: "greet", text: "hi John", origin: "user" })]);
    const written = board.getState().add({ text: "my reply" });
    board.getState().update("greet", { text: "hi John!" });
    const greet = board.getState().stickies.find((s) => s.id === "greet")!;
    expect(stickyLabel(greet)).toBe("from a friend");
    expect(stickyLabel(parseBoard(serializeBoard(board.getState().stickies))!.find((s) => s.id === "greet")!)).toBe("from a friend");
    expect(written.ok && stickyLabel(board.getState().stickies.find((s) => s.id === written.id)!)).toBe("my sticky");
  });

  it("never loses a sticky to an arriving one: a taken id lands under a new one, the same sticky again is skipped", () => {
    const { board } = setup([makeVibe(), makeSticky({ id: "m0", text: "mine" }), makeSticky({ id: "same", text: "hello" })]);
    const link = [
      makeSticky({ id: "m0", text: "theirs" }),
      makeSticky({ id: "same", text: "hello" }),
      makeSticky({ id: "greet", text: "hi" }),
    ];
    board.getState().arrive(link);
    expect(board.getState().stickies.find((s) => s.id === "m0")!.text).toBe("mine");
    expect(study(board).map((s) => s.text)).toEqual(["mine", "hello", "theirs", "hi"]);
    // The same link opened again brings nothing new.
    board.getState().arrive(link);
    expect(study(board)).toHaveLength(4);
  });

  it("says when a full Board leaves some of a link's stickies out", () => {
    const mine = Array.from({ length: MAX_STICKIES - 2 }, (_, i) => makeSticky({ id: `m${i}`, text: "mine" }));
    const { board } = setup([makeVibe(), ...mine]);
    board.getState().arrive([makeSticky({ id: "a", text: "a" }), makeSticky({ id: "b", text: "b" })]);
    expect(board.getState().stickies.map((s) => s.id)).toContain("a");
    expect(board.getState().stickies).toHaveLength(MAX_STICKIES);
    expect(board.getState().notice?.msg).toMatch(/1 sticky from the link couldn't land/);
  });
});
