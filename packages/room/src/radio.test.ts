import { describe, expect, it } from "vitest";
import { createParser } from "@openuidev/react-lang";
import { RECORDED_SCENES } from "./scenes";
import { roomLibrary } from "./library";
import { requestFromAction } from "./radio";

describe("requestFromAction: a Radio suggestion becomes a request", () => {
  it("a chip's @ToAssistant message is the request", () => {
    expect(requestFromAction({ type: "continue_conversation", params: {}, humanFriendlyMessage: "Make the rain heavier" })).toBe(
      "Make the rain heavier",
    );
  });

  it("trims it", () => {
    expect(requestFromAction({ type: "continue_conversation", params: {}, humanFriendlyMessage: "  slower music \n" })).toBe(
      "slower music",
    );
  });

  it("ignores an empty message", () => {
    expect(requestFromAction({ type: "continue_conversation", params: {}, humanFriendlyMessage: "   " })).toBeNull();
  });

  it("ignores other actions (opening links and the like)", () => {
    expect(requestFromAction({ type: "open_url", params: { url: "https://example.com" }, humanFriendlyMessage: "Open" })).toBeNull();
  });

  it("keeps it to the slip's length", () => {
    expect(requestFromAction({ type: "continue_conversation", params: {}, humanFriendlyMessage: "x".repeat(5000) })!.length).toBe(2000);
  });
});

describe("the recorded scenes' Radios", () => {
  const parser = createParser(roomLibrary.toJSONSchema(), "Room");
  for (const scene of RECORDED_SCENES) {
    it(`${scene.title}: parses whole, with a Radio of 2–3 suggestions`, () => {
      const r = parser.parse(scene.program) as { root: { props: Record<string, unknown> } | null; meta: { unresolved: string[] } };
      expect(r.meta.unresolved).toEqual([]);
      const radio = r.root?.props.radio as
        { typeName?: string; props: { suggestions: { props: { label: string; action: unknown } }[] } } | undefined;
      expect(radio?.props.suggestions.length).toBeGreaterThanOrEqual(2);
      for (const s of radio!.props.suggestions) {
        expect(s.props.label.length).toBeGreaterThan(0);
        expect(s.props.action).toBeTruthy();
      }
    });
  }
});

describe("the recorded scenes' statement names", () => {
  for (const scene of RECORDED_SCENES) {
    it(`${scene.title}: every name is defined once (a repeat silently replaces the first)`, () => {
      const names = scene.program
        .split("\n")
        .map((l) => /^\s*([A-Za-z_]\w*)\s*=/.exec(l)?.[1])
        .filter(Boolean);
      expect(names.length).toBe(new Set(names).size);
    });
  }
});
