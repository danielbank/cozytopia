import { describe, expect, it } from "vitest";
import { errorKind, promptVersion, readSession, spanAttributes, type CallInfo } from "./tracing";

const call: CallInfo = {
  purpose: "planning",
  model: "anthropic/claude-sonnet-5.5",
  reasoning: "low",
  promptVersion: "abc1234-0123456789",
  session: "a1b2c3d4e5f6",
};

describe("spanAttributes", () => {
  const attrs = spanAttributes(call, {
    status: "ok",
    servedModel: "anthropic/claude-sonnet-5.5",
    firstTextMs: 912.4,
    outputChars: 640,
    finishReason: "stop",
    promptTokens: 30_000,
    completionTokens: 400,
    cachedTokens: 27_000,
    cost: 0.012,
  });

  it("never carries text: no input, output or message attributes", () => {
    const keys = Object.keys(attrs);
    expect(keys.some((k) => /^(input|output)\./.test(k) || /messages/.test(k))).toBe(false);
  });

  it("records the model, counts, session and purpose", () => {
    expect(attrs["openinference.span.kind"]).toBe("LLM");
    expect(attrs["llm.model_name"]).toBe("anthropic/claude-sonnet-5.5");
    expect(attrs["llm.token_count.total"]).toBe(30_400);
    expect(attrs["llm.token_count.prompt_details.cache_read"]).toBe(27_000);
    expect(attrs["llm.cost.total"]).toBe(0.012);
    expect(attrs["session.id"]).toBe("a1b2c3d4e5f6");
    expect(JSON.parse(attrs.metadata as string)).toMatchObject({
      purpose: "planning",
      prompt_version: "abc1234-0123456789",
      status: "ok",
      output_chars: 640,
      first_text_ms: 912,
    });
  });

  it("leaves out what it doesn't know", () => {
    const bare = spanAttributes({ ...call, session: null, reasoning: "" }, { status: "aborted", outputChars: 0 });
    expect(bare["session.id"]).toBeUndefined();
    expect(bare["llm.token_count.total"]).toBeUndefined();
    expect(bare["llm.model_name"]).toBe(call.model);
    expect(bare["llm.invocation_parameters"]).toBe("{}");
  });
});

describe("readSession", () => {
  it("keeps only short random-looking ids", () => {
    expect(readSession("0f9a8b7c6d5e4f3a")).toBe("0f9a8b7c6d5e4f3a");
    expect(readSession("short")).toBeNull();
    expect(readSession("has spaces in it")).toBeNull();
    expect(readSession("x".repeat(65))).toBeNull();
    expect(readSession(42)).toBeNull();
  });
});

describe("promptVersion", () => {
  it("is the commit and a hash, never the prompt", () => {
    const v = promptVersion("You write rooms. Secret student text.", "0123456789abcdef");
    expect(v).toMatch(/^0123456-[0-9a-f]{10}$/);
    expect(promptVersion("other prompt", "0123456789abcdef")).not.toBe(v);
    expect(promptVersion("p", undefined)).toMatch(/^dev-/);
  });
});

describe("errorKind", () => {
  it("names the error, never its message", () => {
    const err = Object.assign(new Error("the student's words"), { name: "APIError", status: 429 });
    expect(errorKind(err)).toBe("APIError 429");
    expect(errorKind("nope")).toBe("unknown");
  });
});
