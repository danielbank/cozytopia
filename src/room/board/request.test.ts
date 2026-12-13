import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_VIBE_TEXT, freeSpot, makeSticky, makeVibe, parseBoard, serializeBoard } from "./model";
import { keepDraft, sendRequest, setRequestSender, useRequest } from "./request";

afterEach(() => {
  setRequestSender(null);
  useRequest.getState().setStatus({ kind: "idle" });
});

describe("sendRequest", () => {
  it("sends trimmed text to the page's sender", () => {
    const fn = vi.fn();
    setRequestSender(fn);
    expect(sendRequest("  a rainy café  ")).toBe(true);
    expect(fn).toHaveBeenCalledWith("a rainy café");
  });

  it("refuses blank text", () => {
    const fn = vi.fn();
    setRequestSender(fn);
    expect(sendRequest("   \n ")).toBe(false);
    expect(fn).not.toHaveBeenCalled();
  });

  it("refuses while a room is still being built", () => {
    const fn = vi.fn();
    setRequestSender(fn);
    useRequest.getState().setStatus({ kind: "building" });
    expect(sendRequest("make it snow")).toBe(false);
    expect(fn).not.toHaveBeenCalled();
  });

  it("does nothing without a sender", () => {
    expect(sendRequest("hello")).toBe(false);
  });
});

describe("the request's default text", () => {
  it("is empty, so nothing sendable is pre-filled", () => {
    expect(makeVibe().text).toBe(DEFAULT_VIBE_TEXT);
    expect(DEFAULT_VIBE_TEXT).toBe("");
  });

  it("keeps a real request on load", () => {
    const saved = serializeBoard([makeVibe("a treehouse in a storm")]);
    expect(parseBoard(saved)?.find((s) => s.kind === "vibe")?.text).toBe("a treehouse in a storm");
  });
});

describe("freeSpot and the docked slip", () => {
  it("ignores the request slip's stored rectangle", () => {
    const study = makeSticky({ id: "a", x: 24, y: 14 });
    const withVibeThere = freeSpot([makeVibe("x"), study], 1600, 1000);
    const without = freeSpot([study], 1600, 1000);
    expect(withVibeThere).toEqual(without);
  });
});

describe("keepDraft", () => {
  it("keeps an unsent draft when the request changes underneath", () => {
    expect(keepDraft("a treehouse in a storm", "rainy Tokyo", "a snowy cabin")).toBe("a treehouse in a storm");
  });

  it("drops a draft that was just the old request (nothing was written)", () => {
    expect(keepDraft("rainy Tokyo", "rainy Tokyo", "a snowy cabin")).toBeNull();
  });

  it("drops a draft that became the new request (it was sent)", () => {
    expect(keepDraft("a snowy cabin ", "rainy Tokyo", "a snowy cabin")).toBeNull();
  });

  it("leaves no draft alone", () => {
    expect(keepDraft(null, "a", "b")).toBeNull();
  });
});
