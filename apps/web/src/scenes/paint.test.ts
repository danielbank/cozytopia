import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Finding } from "./check";

const calls: string[] = [];
let briefAnswer: object;
/** What each check returns, in order: its findings. */
let checks: Finding[][];

vi.mock("./gateway", () => ({
  askJson: vi.fn(async () => {
    calls.push("brief");
    return { json: briefAnswer, ms: 1, cost: 0.001 };
  }),
  paintPlate: vi.fn(async () => {
    calls.push("plate");
    return { buf: Buffer.from(`plate${calls.filter((c) => c === "plate").length}`), ms: 1, cost: 0.02 };
  }),
}));
vi.mock("./marking", async (orig) => ({
  ...(await orig<typeof import("./marking")>()),
  mark: vi.fn(async (_gw: unknown, _buf: Buffer, extra: string) => {
    calls.push(extra ? `remark:${extra.includes("uncovered-glass")}` : "mark");
    return {
      marking: {
        windows: [
          {
            poly: [
              [0.4, 0.2],
              [0.6, 0.2],
              [0.6, 0.5],
            ],
          },
        ],
        lamps: [{ fixture: "desk", emitter: [0.5, 0.5] }],
        cup: [0.5, 0.6],
      },
      ms: 1,
      cost: 0.01,
      tries: 1,
    };
  }),
}));
vi.mock("./snap", () => ({ snapWindows: vi.fn(async (_b: Buffer, m: { windows: unknown }) => m.windows) }));
vi.mock("./check", async (orig) => ({
  ...(await orig<typeof import("./check")>()),
  geometry: () => [],
  verify: vi.fn(async () => ({ findings: checks.shift() ?? [], verdict: {}, ms: 1, cost: 0.007 })),
}));

const { paint } = await import("./paint");
const gw = { apiKey: "k", baseURL: "http://x" };
const BRIEF = { name: "n", room: "r", view: "v", lamp: "l", details: "d", animal: null, stars: 0.4, mood: null };
const fail: Finding[] = [{ kind: "uncovered-glass", detail: "the left pane", fix: "remark" }];

beforeEach(() => {
  calls.length = 0;
  briefAnswer = BRIEF;
  checks = [];
});

describe("paint", () => {
  it("stops at a refused brief, painting nothing", async () => {
    briefAnswer = { refused: true };
    const r = await paint(gw, "x");
    expect(r.kind).toBe("refused");
    expect(calls).toEqual(["brief"]);
  });

  it("keeps a plate that passes the first check, with its slips", async () => {
    checks = [[{ kind: "creature", detail: "a cat", fix: "slip" }]];
    const r = await paint(gw, "x");
    expect(r.kind).toBe("painted");
    if (r.kind !== "painted") return;
    expect(r.steps).toEqual(["brief", "paint", "mark"]);
    expect(r.findings.map((f) => f.kind)).toEqual(["creature"]);
    expect(r.brief.stars).toBe(0.4);
  });

  it("re-marks the same plate with the findings, then passes", async () => {
    checks = [fail, []];
    const r = await paint(gw, "x");
    expect(r.kind).toBe("painted");
    expect(calls).toEqual(["brief", "plate", "mark", "remark:true"]);
    if (r.kind === "painted") expect(r.plate.toString()).toBe("plate1");
  });

  it("repaints once after a failed re-mark, and keeps the new plate", async () => {
    checks = [fail, fail, []];
    const r = await paint(gw, "x");
    expect(r.kind).toBe("painted");
    expect(calls).toEqual(["brief", "plate", "mark", "remark:true", "plate", "mark"]);
    if (r.kind === "painted") expect(r.plate.toString()).toBe("plate2");
  });

  it("falls back when the ladder runs out", async () => {
    checks = [fail, fail, fail];
    const r = await paint(gw, "x");
    expect(r).toMatchObject({ kind: "fallback", reason: "unmarkable", steps: ["brief", "paint", "mark", "remark", "repaint"] });
    expect(r.cost).toBeCloseTo(0.001 + 2 * 0.02 + 3 * 0.017);
  });

  it("falls back at once on an unsuitable plate, with no retry", async () => {
    checks = [[...fail, { kind: "unsuitable", fix: "reject" }]];
    const r = await paint(gw, "x");
    expect(r).toMatchObject({ kind: "fallback", reason: "unsuitable" });
    expect(calls).toEqual(["brief", "plate", "mark"]);
  });

  it("stops before the next paid step when the request is aborted", async () => {
    const ac = new AbortController();
    ac.abort();
    await expect(paint(gw, "x", ac.signal)).rejects.toThrow();
    expect(calls).toEqual([]);
  });
});
