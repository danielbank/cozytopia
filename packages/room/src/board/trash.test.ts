import { describe, expect, it } from "vitest";
import { makeSticky, makeVibe } from "./model";
import { TRASH_DAYS, ago, fitTrash, parseTrash, serializeTrash, trashAfter } from "./trash";

const none = new Set<string>();
const note = (id: string, text = id) => makeSticky({ id, text });

describe("what goes in the trash", () => {
  it("a sticky that leaves the wall, newest first", () => {
    const a = note("a"),
      b = note("b");
    const one = trashAfter([], [makeVibe(), a, b], [makeVibe(), b], none, 1);
    const two = trashAfter(one, [makeVibe(), b], [makeVibe()], none, 2);
    expect(two.map((t) => [t.sticky.id, t.at])).toEqual([
      ["b", 2],
      ["a", 1],
    ]);
  });

  it("not the Vibe, untouched scene samples, blank notes, or notes put away", () => {
    const prev = [makeVibe(), note("sample", "x"), note("blank", "  "), note("away"), note("kept")];
    prev[1] = { ...prev[1]!, temporary: true };
    expect(trashAfter([], prev, [], new Set(["away"]), 1).map((t) => t.sticky.id)).toEqual(["kept"]);
  });

  it("a sticky that comes back by any route leaves the trash", () => {
    const a = note("a");
    const trashed = trashAfter([], [a], [], none, 1);
    expect(trashAfter(trashed, [], [a], none, 2)).toEqual([]);
  });

  it("nothing changed: the same trash", () => {
    const items = trashAfter([], [note("a")], [], none, 1);
    expect(trashAfter(items, [note("b")], [note("b")], none, 2)).toBe(items);
  });

  it("keeps any number for its days, however many go at once", () => {
    const many = Array.from({ length: 45 }, (_, i) => note(`n${i}`));
    expect(trashAfter([], many, [], none, 1)).toHaveLength(45);
  });

  it("lets go of what's past its days", () => {
    const day = 24 * 60 * 60 * 1000;
    const items = [...trashAfter([], [note("new")], [], none, TRASH_DAYS * day), ...trashAfter([], [note("old")], [], none, 0)];
    expect(fitTrash(items, TRASH_DAYS * day + 1).map((t) => t.sticky.id)).toEqual(["new"]);
  });

  it("when it's more than storage holds, the oldest go first", () => {
    const items = [3, 2, 1].map((at) => ({ sticky: note(`n${at}`, "x".repeat(500)), at }));
    const fits = serializeTrash(items.slice(0, 2)).length;
    expect(fitTrash(items, 4, fits).map((t) => t.sticky.id)).toEqual(["n3", "n2"]);
    expect(fitTrash(items, 4)).toBe(items);
  });

  it("survives storage, and drops what it can't read", () => {
    const items = trashAfter([], [note("a")], [], none, 5);
    expect(parseTrash(serializeTrash(items))).toEqual(items);
    expect(parseTrash('{"items":[{"sticky":{"kind":"vibe"}},"junk"]}')).toEqual([]);
    expect(parseTrash("nope")).toBeNull();
  });
});

describe("ago", () => {
  it("says how long ago in a few words", () => {
    const m = 60_000;
    expect([ago(0, 30_000), ago(0, 5 * m), ago(0, 130 * m), ago(0, 50 * 60 * m)]).toEqual(["just now", "5 min ago", "2 h ago", "2 d ago"]);
  });
});

describe("one move, one row", () => {
  it("stickies a plan or a link takes off the wall share a row; a lone one reads as itself", async () => {
    const { trashRows } = await import("./trash");
    const g = { id: "g1", label: "Replaced by your AI's setup" };
    const moved = trashAfter([], [note("t", "## Today\n- [ ] read"), note("d", "## Dates")], [], none, 2, g);
    const items = [...moved, ...trashAfter([], [note("mine", "my note\nsecond line")], [], none, 1)];
    const rows = trashRows(items);
    expect(rows.map((r) => [r.title, r.items.length])).toEqual([
      ["Replaced by your AI's setup", 2],
      ["my note", 1],
    ]);
    expect(rows[0]!.preview).toBe("2 stickies: Today, Dates");
    expect(rows[1]!.preview).toBe("second line");
    const lone = trashRows(trashAfter([], [note("t", "## Today")], [], none, 3, { id: "g2", label: "Replaced by your new plan" }));
    expect([lone[0]!.title, lone[0]!.preview]).toEqual(["Today", "Replaced by your new plan"]);
  });

  it("a group survives storage", () => {
    const items = trashAfter([], [note("a")], [], none, 5, { id: "g", label: "Replaced by your new plan" });
    expect(parseTrash(serializeTrash(items))?.[0]?.group).toEqual({ id: "g", label: "Replaced by your new plan" });
  });
});
