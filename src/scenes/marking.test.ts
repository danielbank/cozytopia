import { describe, expect, it } from "vitest";
import { FRONT_PROMPT, remarkPrompt } from "./marking";

describe("remarkPrompt", () => {
  it("lists the check's findings", () => {
    const p = remarkPrompt([{ kind: "uncovered-glass", detail: "the right pane" }, { kind: "cup-missed" }]);
    expect(p).toContain("- uncovered-glass: the right pane\n- cup-missed");
    expect(p).not.toContain(FRONT_PROMPT);
  });

  it("asks for front outlines when cyan lay on objects in front of the glass", () => {
    const p = remarkPrompt([{ kind: "cyan-off-glass", detail: "window 2: the wicker chair" }]);
    expect(p.startsWith(FRONT_PROMPT)).toBe(true);
  });
});
