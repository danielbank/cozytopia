import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const annotateSpans = vi.fn();
const later: (() => Promise<void> | void)[] = [];
vi.mock("@arizeai/ax-client", () => ({ annotateSpans: (...a: unknown[]) => annotateSpans(...a), createClient: () => ({}) }));
vi.mock("botid/server", () => ({ checkBotId: async () => ({ isBot: false, isVerifiedBot: false }) }));
vi.mock("next/server", async (orig) => ({
  ...(await orig<typeof import("next/server")>()),
  after: (fn: () => Promise<void>) => later.push(fn),
}));

const { POST } = await import("./route");

const post = (body: unknown, headers: Record<string, string> = { "sec-fetch-site": "same-origin" }) =>
  POST(
    new Request("http://localhost/api/feedback", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }) as never,
  );

const runAfter = async () => {
  for (const fn of later.splice(0)) await fn();
};

describe("POST /api/feedback", () => {
  beforeEach(() => {
    vi.stubEnv("ARIZE_SPACE_ID", "space");
    vi.stubEnv("ARIZE_API_KEY", "key");
    annotateSpans.mockReset();
    later.length = 0;
  });
  afterEach(() => vi.unstubAllEnvs());

  it("writes the label onto the reply's span, after answering", async () => {
    const res = await post({ span: "0123456789abcdef", label: "music" });
    expect(res.status).toBe(202);
    expect(annotateSpans).not.toHaveBeenCalled();
    await runAfter();
    expect(annotateSpans).toHaveBeenCalledWith(
      expect.objectContaining({
        project: "cozytopia",
        annotations: [{ recordId: "0123456789abcdef", values: [{ name: "student-feedback", label: "music" }] }],
      }),
    );
  });

  it("takes only a span id and one of the labels: never text", async () => {
    expect((await post({ span: "0123456789abcdef", label: "the music was too loud" })).status).toBe(400);
    expect((await post({ span: "../../etc", label: "down" })).status).toBe(400);
    expect((await post({ label: "down" })).status).toBe(400);
    expect(later).toHaveLength(0);
  });

  it("only answers this site's pages", async () => {
    expect((await post({ span: "0123456789abcdef", label: "down" }, { "sec-fetch-site": "cross-site" })).status).toBe(403);
  });

  it("says so when tracing isn't set up", async () => {
    vi.stubEnv("ARIZE_API_KEY", "");
    expect((await post({ span: "0123456789abcdef", label: "down" })).status).toBe(503);
  });

  it("retries while Arize hasn't stored the span yet", async () => {
    vi.useFakeTimers();
    annotateSpans.mockRejectedValueOnce(Object.assign(new Error("Span not found"), { statusCode: 404 })).mockResolvedValueOnce(undefined);
    await post({ span: "0123456789abcdef", label: "down" });
    const done = runAfter();
    await vi.advanceTimersByTimeAsync(5_000);
    await done;
    expect(annotateSpans).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
});
