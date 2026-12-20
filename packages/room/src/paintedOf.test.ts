import { createStreamingParser } from "@openuidev/lang-core";
import { describe, expect, it } from "vitest";
import { paintedOf, roomLibrary } from "./library";

const WORDS = "a stone observatory with a brass telescope";
const head = `root = Room("Kepler's Observatory", scene, track, board, radio)
scene = Scene(still, 22, [])
still = Painted("${WORDS}", "prague-window-bench")
`;

/** The Scene's `still` node from a streaming parse of `text`. */
function stillNode(text: string) {
  const parser = createStreamingParser(roomLibrary.toJSONSchema(), "Room");
  const root = parser.set(text).root as { props?: { scene?: { props?: { still?: unknown } } } } | null;
  return root?.props?.scene?.props?.still;
}

describe("paintedOf", () => {
  it("reads a finished Painted statement while a later line is still streaming", () => {
    // The model is mid-way through the Track line: the parser flags the whole pass partial,
    // and the Renderer keeps that node for the Scene (it ignores `partial` when comparing).
    const node = stillNode(head + 'track = Track("stella-by-starlight", 82, [keys, ba');
    expect(paintedOf(node)).toEqual({ words: WORDS, fallback: "prague-window-bench", id: null });
  });

  it("reads it once the program is complete", () => {
    expect(paintedOf(stillNode(head))).toEqual({ words: WORDS, fallback: "prague-window-bench", id: null });
  });

  it("waits for the words and the fallback", () => {
    expect(paintedOf(stillNode(head.replace(`, "prague-window-bench"`, "")))).toBeNull();
  });
});
