import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { boardStore } from "../board/store";
import { makeSticky, makeVibe } from "../board/model";
import { originOf } from "./origin";

// The landing reads the browser's storage and size; a small stand-in is enough.
const mem = new Map<string, string>();
vi.stubGlobal("window", {
  innerWidth: 1440,
  innerHeight: 900,
  addEventListener: () => {},
  removeEventListener: () => {},
  localStorage: {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  },
});

const { dismissLanding, landBoard, landingStore, landPlan, loadPending, planFor, showBar, undoLanding } = await import("./landing");
const { readSystem } = await import("./snapshot");

const mine = () => [makeVibe(), makeSticky({ id: "mine", text: "## Mine\n- [ ] read ch. 7", origin: "user" })];
const ids = () => boardStore.getState().stickies.map((s) => s.id);

beforeEach(() => {
  vi.useFakeTimers();
  mem.clear();
  boardStore.setState({ stickies: mine(), editing: null, notice: null });
  landingStore.setState({ bar: null, silent: false });
});
afterEach(() => vi.useRealTimers());

describe("a setup link's System", () => {
  const planned = () => planFor(readSystem('root = System([dump])\ndump = Capture(["buy index cards"])'), "Shared", false);

  it("can be undone from the moment the bar shows, before it has landed", () => {
    landPlan(planned(), false, 600);
    expect(loadPending()?.board.map((s) => s.id)).toEqual(["vibe", "mine"]);
    undoLanding();
    vi.advanceTimersByTime(5000);
    expect(ids()).toEqual(["vibe", "mine"]);
    expect(loadPending()).toBeNull();
  });

  it("a Board from a second link cancels the first link's System still waiting to land", () => {
    landPlan(planned(), false, 600);
    landBoard([makeVibe(), makeSticky({ id: "theirs", text: "theirs" })], false);
    vi.advanceTimersByTime(5000);
    expect(ids()).toEqual(["vibe", "theirs"]);
    undoLanding();
    expect(ids()).toEqual(["vibe", "mine"]);
  });
});

describe("a Room link after a setup link", () => {
  it("dismissing its bar leaves the setup link's Undo standing, and its bar comes back", () => {
    landBoard([makeVibe(), makeSticky({ id: "theirs", text: "theirs" })], false);
    showBar({ kind: "plan", how: "board", before: 1 });
    showBar({ kind: "room", before: 0 });
    dismissLanding();
    expect(landingStore.getState().bar).toMatchObject({ kind: "plan", restored: true });
    undoLanding();
    expect(ids()).toEqual(["vibe", "mine"]);
  });

  it("with no setup link before it, dismissing it just closes the bar", () => {
    showBar({ kind: "room", before: 0 });
    dismissLanding();
    expect(landingStore.getState().bar).toBeNull();
  });
});

describe("the origin the page for AIs names", () => {
  const h = (o: Record<string, string>) => new Headers(o);
  it("takes the first of a proxy chain's hosts and protocols", () => {
    expect(originOf(h({ "x-forwarded-host": "cozytopia.app, internal:8080", "x-forwarded-proto": "https,http" }))).toBe(
      "https://cozytopia.app",
    );
  });
  it("refuses a host that isn't one, and an unknown protocol", () => {
    expect(originOf(h({ host: 'evil.com"><script>' }), "https://fallback.app")).toBe("https://fallback.app");
    expect(originOf(h({ host: "cozytopia.app", "x-forwarded-proto": "javascript" }))).toBe("https://cozytopia.app");
    expect(originOf(h({ host: "localhost:3123" }))).toBe("http://localhost:3123");
  });
});

describe("What changed?", () => {
  it("names what's new and where the old stickies went", async () => {
    const { fromBefore, landingChange } = await import("./landing");
    const before = [
      makeVibe(),
      makeSticky({ id: "todo", text: "- [ ] read ch. 7" }),
      makeSticky({ id: "note", text: "note" }),
      makeSticky({ id: "old-plan", text: "## Today" }),
    ];
    const now = [makeVibe(), makeSticky({ id: "today", text: "## Today" }), makeSticky({ id: "dump", text: "## Brain dump" })];
    const c = landingChange(before, now, ["note"], "system");
    expect(c.added.map((s) => s.id)).toEqual(["today", "dump"]);
    expect([c.putAway, c.deleted, c.todosRescued]).toEqual([1, 2, true]);
    expect(fromBefore(c)).toEqual([
      "Your open to-dos are in the new Loose ends.",
      "1 sticky put away: bring it back from Once a week.",
      "2 stickies in Recently deleted.",
    ]);
  });

  it("names a sticky edited in place, but not one only moved or resized", async () => {
    const { landingChange } = await import("./landing");
    const todo = makeSticky({ id: "todo", text: "- [ ] read ch. 7" });
    const note = makeSticky({ id: "note", text: "note" });
    const c = landingChange(
      [makeVibe(), todo, note],
      [makeVibe(), { ...todo, text: "- [x] read ch. 7" }, { ...note, x: note.x + 10, w: note.w + 40 }],
      [],
      "board",
    );
    expect(c.changed.map((s) => s.id)).toEqual(["todo"]);
    expect(c.added).toEqual([]);
  });

  it("names a Jam sticky whose sound changed", async () => {
    const { landingChange } = await import("./landing");
    const jam = makeSticky({ id: "j", kind: "jam", jam: { voice: "rhodes", pedal: false, wobble: false, octave: 0, level: 0.75 } });
    const c = landingChange([makeVibe(), jam], [makeVibe(), { ...jam, jam: { ...jam.jam!, voice: "harp" } }], [], "board");
    expect(c.changed.map((s) => s.id)).toEqual(["j"]);
  });
});

describe("a setup link's board with two Jam stickies", () => {
  it("lands with the first only", () => {
    landBoard([makeVibe(), makeSticky({ id: "j1", kind: "jam" }), makeSticky({ id: "j2", kind: "jam" })], false);
    expect(
      boardStore
        .getState()
        .stickies.filter((s) => s.kind === "jam")
        .map((s) => s.id),
    ).toEqual(["j1"]);
  });
});
