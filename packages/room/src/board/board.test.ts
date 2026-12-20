import { describe, expect, it } from "vitest";
import {
  MAX_BYTES,
  MAX_CHARS,
  MAX_STICKIES,
  MAX_STORED,
  MIN_SIZE,
  STORAGE_KEY,
  makeSticky,
  makeVibe,
  nextTilt,
  parseBoard,
  roughDayLead,
  snapAngle,
  tickedCount,
  toggleTask,
  untickAll,
} from "./model";
import { loadBoard, saveBoard, type StorageLike } from "./persist";
import { createBoardStore } from "./store";

function memoryStorage(initial: Record<string, string> = {}): StorageLike & { data: Record<string, string> } {
  const data = { ...initial };
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => void (data[k] = v) };
}

describe("store caps", () => {
  it("rejects a sticky past the cap", () => {
    const store = createBoardStore();
    for (let i = 1; i < MAX_STICKIES; i++) expect(store.getState().add().ok).toBe(true);
    expect(store.getState().stickies).toHaveLength(MAX_STICKIES);
    expect(store.getState().add()).toEqual({ ok: false, reason: "full" });
    expect(store.getState().stickies).toHaveLength(MAX_STICKIES);
    expect(store.getState().notice?.msg).toMatch(/full/);
  });

  it("truncates text and clamps size", () => {
    const store = createBoardStore();
    const r = store.getState().add({ text: "a".repeat(MAX_CHARS + 50) });
    if (!r.ok) throw new Error("add failed");
    store.getState().update(r.id, { w: 10, h: 9999 });
    const s = store.getState().stickies.find((x) => x.id === r.id)!;
    expect(s.text).toHaveLength(MAX_CHARS);
    expect([s.w, s.h]).toEqual([MIN_SIZE, MAX_STORED]);
  });

  it("keeps the Vibe sticky: never deleted, always exactly one", () => {
    const store = createBoardStore();
    const vibe = store.getState().stickies[0]!;
    expect(vibe.kind).toBe("vibe");
    expect(store.getState().remove(vibe.id)).toBe(false);
    expect(store.getState().stickies).toHaveLength(1);
  });

  it("deletes with undo back into the same place", () => {
    const store = createBoardStore();
    const a = store.getState().add({ text: "a" });
    store.getState().add({ text: "b" });
    if (!a.ok) throw new Error("add failed");
    expect(store.getState().remove(a.id)).toBe(true);
    expect(store.getState().stickies.map((s) => s.text)).toEqual([makeVibe().text, "b"]);
    store.getState().notice!.undo!();
    expect(store.getState().stickies.map((s) => s.text)).toEqual([makeVibe().text, "a", "b"]);
  });

  it("rejects a save over the byte budget and keeps the old copy", () => {
    const storage = memoryStorage();
    expect(saveBoard([makeVibe()], storage).ok).toBe(true);
    const before = storage.data[STORAGE_KEY];
    // 50 full stickies of Japanese (3 bytes a character) are ~300 KB, over 256 KB.
    const huge = Array.from({ length: MAX_STICKIES }, () => makeSticky({ text: "あ".repeat(MAX_CHARS) }));
    const r = saveBoard(huge, storage);
    expect(r).toMatchObject({ ok: false, reason: "too-big" });
    expect(r.bytes).toBeGreaterThan(MAX_BYTES);
    expect(storage.data[STORAGE_KEY]).toBe(before);
  });

  it("survives storage that throws", () => {
    const broken: StorageLike = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(loadBoard(broken)).toBeNull();
    expect(saveBoard([makeVibe()], broken)).toMatchObject({ ok: false, reason: "unavailable" });
  });
});

describe("sanitizing on load", () => {
  it("round-trips a saved Board", () => {
    const storage = memoryStorage();
    const list = [makeVibe("rain"), makeSticky({ text: "- [ ] tea", color: "mint", x: 40, y: 20, rotation: 12 })];
    saveBoard(list, storage);
    expect(loadBoard(storage)).toEqual(list);
  });

  it("drops junk, clamps numbers and dedupes ids", () => {
    const json = JSON.stringify({
      v: 1,
      stickies: [
        null,
        "nope",
        { text: "no id" },
        { id: "x".repeat(65) },
        { id: "a", text: 42, color: "neon", x: -50, y: 400, w: 5, h: 1e9, rotation: 450, kind: "weird", origin: "alien" },
        { id: "a", text: "duplicate" },
      ],
    });
    const out = parseBoard(json)!;
    expect(out.map((s) => s.id)).toEqual(["vibe", "a"]); // a Vibe sticky is added when missing
    expect(out[1]).toMatchObject({
      text: "",
      color: "butter",
      x: 0,
      y: 95,
      w: MIN_SIZE,
      h: MAX_STORED,
      rotation: 90,
      kind: "study",
      origin: "user",
    });
  });

  it("keeps a plan's level on its Weekly reset, and drops a level it doesn't know", () => {
    const json = JSON.stringify({
      stickies: [
        { id: "r", text: "## Weekly reset", plan: { part: "reset", level: "Owned" } },
        { id: "q", text: "x", plan: { part: "reset", level: "Boss" } },
      ],
    });
    const out = parseBoard(json)!;
    expect(out.find((s) => s.id === "r")?.plan).toEqual({ part: "reset", level: "Owned" });
    expect(out.find((s) => s.id === "q")?.plan).toEqual({ part: "reset" });
  });

  it("keeps exactly one Vibe sticky", () => {
    const out = parseBoard(
      JSON.stringify({
        stickies: [
          { id: "v1", kind: "vibe" },
          { id: "v2", kind: "vibe" },
        ],
      }),
    )!;
    expect(out.filter((s) => s.kind === "vibe").map((s) => s.id)).toEqual(["v1"]);
    expect(out).toHaveLength(2);
  });

  it("caps the count and truncates long text", () => {
    const stickies = Array.from({ length: 80 }, (_, i) => ({ id: `s${i}`, text: "x".repeat(MAX_CHARS + 10) }));
    const out = parseBoard(JSON.stringify({ stickies }))!;
    expect(out.length).toBeLessThanOrEqual(MAX_STICKIES + 1);
    expect(out.every((s) => s.text.length <= MAX_CHARS)).toBe(true);
  });

  it("returns null for broken or missing data", () => {
    expect(parseBoard(null)).toBeNull();
    expect(parseBoard("{not json")).toBeNull();
    expect(parseBoard(JSON.stringify({ stickies: "nope" }))).toBeNull();
    expect(parseBoard("x".repeat(MAX_BYTES + 1))).toBeNull();
  });
});

describe("checkbox write-back", () => {
  const md = "## Tonight\n- [ ] Read chapter 4\n- [x] Make tea\n* [X] Star bullet\n1. [ ] Numbered\nnot a [ ] task";

  it("ticks and unticks only the given line", () => {
    const ticked = toggleTask(md, 1);
    expect(ticked.split("\n")[1]).toBe("- [x] Read chapter 4");
    expect(toggleTask(ticked, 1)).toBe(md);
    expect(toggleTask(md, 2).split("\n")[2]).toBe("- [ ] Make tea");
    expect(toggleTask(md, 3).split("\n")[3]).toBe("* [ ] Star bullet");
    expect(toggleTask(md, 4).split("\n")[4]).toBe("1. [x] Numbered");
  });

  it("leaves non-task lines and missing lines alone", () => {
    expect(toggleTask(md, 0)).toBe(md);
    expect(toggleTask(md, 5)).toBe(md);
    expect(toggleTask(md, 99)).toBe(md);
  });

  it("writes through the store", () => {
    const store = createBoardStore();
    const r = store.getState().add({ text: "- [ ] one\n- [ ] two" });
    if (!r.ok) throw new Error("add failed");
    store.getState().toggleTask(r.id, 1);
    expect(store.getState().stickies.find((s) => s.id === r.id)!.text).toBe("- [ ] one\n- [x] two");
  });
});

describe("a rough day's lead", () => {
  it('a generic "only the first" line leads with the first task itself, ticked or not', () => {
    const text = "## Today\n- [ ] Open the maths sheet · 10 min\n- [ ] Do questions 2 to 5 · 15 min";
    expect(roughDayLead(text, "Only the first Must")).toEqual({ task: { line: 1, text: "- [ ] Open the maths sheet · 10 min" } });
    expect(roughDayLead(text.replace("[ ] Open", "[x] Open"), "only the first step")).toMatchObject({ task: { line: 1 } });
  });

  it("the model's own words stay; a list with no tasks keeps the line", () => {
    expect(roughDayLead("## Morning\n- [ ] Pack the bag", "Just pack the bag")).toEqual({ say: "Just pack the bag" });
    expect(roughDayLead("## Today\nnothing yet", "Only the first Must")).toEqual({ say: "Only the first Must" });
  });
});

describe("rotation snap", () => {
  it("snaps within 4° of a right angle", () => {
    expect(snapAngle(3)).toEqual({ angle: 0, snapped: true });
    expect(snapAngle(-4)).toEqual({ angle: 0, snapped: true });
    expect(snapAngle(87)).toEqual({ angle: 90, snapped: true });
    expect(snapAngle(-92)).toEqual({ angle: -90, snapped: true });
    expect(snapAngle(178)).toEqual({ angle: 180, snapped: true });
    expect(snapAngle(-177)).toEqual({ angle: 180, snapped: true });
  });

  it("leaves other angles free and folds them into (-180, 180]", () => {
    expect(snapAngle(4.5)).toEqual({ angle: 4.5, snapped: false });
    expect(snapAngle(45)).toEqual({ angle: 45, snapped: false });
    expect(snapAngle(400)).toEqual({ angle: 40, snapped: false });
    expect(snapAngle(-200)).toEqual({ angle: 160, snapped: false });
    expect(snapAngle(272)).toEqual({ angle: -90, snapped: true });
  });
});

describe("Start fresh", () => {
  const md = "## Morning\n- [x] Water\n- [ ] Stretch\n* [X] Make bed\n1. [x] Read\nNot a task [x]";

  it("unticks every task item and leaves the rest alone", () => {
    expect(untickAll(md)).toBe("## Morning\n- [ ] Water\n- [ ] Stretch\n* [ ] Make bed\n1. [ ] Read\nNot a task [x]");
    expect(tickedCount(md)).toBe(3);
    expect(tickedCount(untickAll(md))).toBe(0);
  });

  it("goes through the store, with an Undo", () => {
    const store = createBoardStore();
    const id = (store.getState().add({ text: md }) as { id: string }).id;
    store.getState().startFresh(id);
    const s = () => store.getState().stickies.find((x) => x.id === id)!;
    expect(tickedCount(s().text)).toBe(0);
    expect(store.getState().notice?.msg).toBe("3 items unticked.");
    store.getState().notice!.undo!();
    expect(s().text).toBe(md);
  });

  it("does nothing on a sticky with nothing ticked", () => {
    const store = createBoardStore();
    const id = (store.getState().add({ text: "- [ ] one" }) as { id: string }).id;
    store.getState().startFresh(id);
    expect(store.getState().notice).toBeNull();
  });
});

describe("nextTilt", () => {
  it("steps through the tilts and wraps around", () => {
    expect(nextTilt(-8)).toBe(-4);
    expect(nextTilt(0)).toBe(4);
    expect(nextTilt(8)).toBe(-8);
  });
  it("moves on from a tilt between steps, or a full turn away", () => {
    expect(nextTilt(2.3)).toBe(4);
    expect(nextTilt(-1.2)).toBe(0);
    expect(nextTilt(363)).toBe(4);
    expect(nextTilt(30)).toBe(-8);
  });
});
