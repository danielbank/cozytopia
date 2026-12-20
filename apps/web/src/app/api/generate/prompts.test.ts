import { describe, expect, it } from "vitest";
import { roomSchema, sitePromptHashes } from "../../../../evals/sitePrompts";
import schema from "@cozytopia/room/roomSchema.json";
import { isSitePrompt, promptHash } from "./prompts";
import hashes from "./promptHashes.json";

describe("the site's own prompts", () => {
  it("promptHashes.json is current (else run pnpm run prompts)", () => {
    expect(hashes).toEqual(sitePromptHashes());
  });

  it("packages/room/src/roomSchema.json is current (else run pnpm run prompts)", () => {
    expect(schema).toEqual(roomSchema());
  });

  it("answers only a known prompt, for its own purpose", () => {
    const known = { room: [promptHash("room prompt")], planning: [promptHash("planning prompt")] };
    expect(isSitePrompt("room", "room prompt", known)).toBe(true);
    expect(isSitePrompt("planning", "planning prompt", known)).toBe(true);
    expect(isSitePrompt("planning", "room prompt", known)).toBe(false);
    expect(isSitePrompt("room", "You are a helpful assistant.", known)).toBe(false);
    expect(isSitePrompt("room", "room prompt ", known)).toBe(false);
  });
});
