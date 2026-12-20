import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { boardStore } from "../board/store";
import { makeSticky, makeVibe } from "../board/model";
import { RECORDED_SCENES } from "../scenes";
import type { Opened } from "./snapshot";

// The landing keeps Undo in the browser's storage; a small stand-in is enough.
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

const { inPageApi, setPageHandlers } = await import("./inPageApi");
const { landBoard } = await import("./landing");

const scene = RECORDED_SCENES[0]!.id;
let opened: Opened[] = [];
let busy: string | null = null;
let outcome: { outcome: "patch" | "new-room" | "failed" | "busy"; error?: string | null } = { outcome: "patch" };
const sent: string[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  mem.clear();
  opened = [];
  busy = null;
  sent.length = 0;
  outcome = { outcome: "patch" };
  boardStore.setState({ stickies: [makeVibe(), makeSticky({ id: "todo", text: "- [ ] read ch. 7" })], editing: null, notice: null });
  setPageHandlers({
    sceneIds: RECORDED_SCENES.map((s) => s.id),
    busy: () => busy,
    open: (o) => {
      opened.push(o);
      if (o.board) landBoard(o.board, false);
    },
    request: async (t) => {
      sent.push(t);
      return outcome;
    },
  });
});
afterEach(() => {
  setPageHandlers(null);
  vi.useRealTimers();
});

/** Run a call that waits on timers to the end. */
async function settle<T>(p: Promise<T>): Promise<T> {
  await vi.runAllTimersAsync();
  return p;
}

describe("window.cozytopia: reads", () => {
  it("installs itself on the window and explains itself", () => {
    expect((window as unknown as { cozytopia: unknown }).cozytopia).toBe(inPageApi);
    expect(inPageApi.help()).toContain("open(snapshot)");
  });

  it("gives the Snapshot and the Board summary", async () => {
    const snap = await inPageApi.snapshot();
    expect(snap.v).toBeGreaterThanOrEqual(1);
    expect(await inPageApi.summary()).toContain("read ch. 7");
  });
});

describe("window.cozytopia: open", () => {
  it("opens a Board edit and says what changed", async () => {
    const board = boardStore.getState().stickies.map((s) => (s.id === "todo" ? { ...s, text: "- [x] read ch. 7" } : s));
    const r = await settle(inPageApi.open(JSON.stringify({ v: 1, room: { scene }, board })));
    expect(r).toEqual({ ok: true, changed: ["Changed: read ch. 7"] });
    expect(opened).toHaveLength(1);
  });

  it("keeps a running timer running when the AI's Snapshot carries it back", async () => {
    const running = makeSticky({
      id: "t",
      kind: "timer",
      text: "Focus",
      timer: { minutes: 25, endsAt: Date.now() + 60_000, leftMs: null, done: false } as never,
    });
    boardStore.setState({ stickies: [makeVibe(), running] });
    const stopped = { ...running, timer: { minutes: 25, endsAt: null, leftMs: null, done: false } };
    await settle(inPageApi.open({ v: 1, room: { scene }, board: [makeVibe(), stopped] }));
    expect(opened[0]!.board!.find((s) => s.id === "t")!.timer!.endsAt).toBe(running.timer!.endsAt);
  });

  it("refuses, changing nothing, when the student is busy", async () => {
    busy = "the Planning pad is open";
    expect(await inPageApi.open({ v: 1, room: { scene } })).toEqual({ ok: false, reason: "busy", detail: "the Planning pad is open" });
    expect(opened).toEqual([]);
  });

  it("refuses what doesn't read, rather than opening half of it", async () => {
    expect(await inPageApi.open("{nope")).toMatchObject({ ok: false, reason: "invalid", errors: ["not JSON"] });
    expect(await inPageApi.open({ room: { scene } })).toMatchObject({ ok: false, reason: "invalid" });
    expect(await inPageApi.open({ v: 1, room: { scene }, board: "junk" })).toMatchObject({
      ok: false,
      reason: "invalid",
      errors: ["the board or system couldn't be read"],
    });
    expect(await inPageApi.open({ v: 1, room: { scene: "atlantis" } })).toMatchObject({ ok: false, reason: "invalid" });
    expect(opened).toEqual([]);
  });
});

describe("window.cozytopia: request", () => {
  it("sends through the slip and answers once the room is built", async () => {
    const r = await inPageApi.request("  make it rain  ");
    expect(sent).toEqual(["make it rain"]);
    expect(r).toMatchObject({ ok: true, room: "patch" });
  });

  it("says when the room's AI is resting, or why a request failed", async () => {
    outcome = { outcome: "failed", error: "HTTP 402" };
    expect(await inPageApi.request("rain")).toMatchObject({ ok: false, reason: "resting" });
    outcome = { outcome: "failed", error: "network down" };
    expect(await inPageApi.request("rain")).toEqual({ ok: false, reason: "failed", detail: "network down" });
  });

  it("refuses an empty request, and waits for a busy student", async () => {
    expect(await inPageApi.request("   ")).toMatchObject({ ok: false, reason: "invalid" });
    busy = "the student is writing in a sticky";
    expect(await inPageApi.request("rain")).toMatchObject({ ok: false, reason: "busy" });
    expect(sent).toEqual([]);
  });

  it("isn't ready before the page has lent its handlers", async () => {
    setPageHandlers(null);
    expect(await inPageApi.request("rain")).toMatchObject({ ok: false, reason: "not-ready" });
  });
});
