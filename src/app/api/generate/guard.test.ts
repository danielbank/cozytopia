import { afterEach, describe, expect, it, test, vi } from "vitest";
import { clientIp, createRateLimiter, roomGatewayKey, sameOrigin } from "./guard";

const h = (o: Record<string, string>) => new Headers(o);

describe("sameOrigin", () => {
  test("a fetch from the page itself passes", () => {
    expect(sameOrigin(h({ "sec-fetch-site": "same-origin" }))).toBe(true);
  });
  test("another site, or no browser context, is refused", () => {
    expect(sameOrigin(h({ "sec-fetch-site": "cross-site" }))).toBe(false);
    expect(sameOrigin(h({ "sec-fetch-site": "same-site" }))).toBe(false);
    expect(sameOrigin(h({ "sec-fetch-site": "none" }))).toBe(false);
  });
  test("without Sec-Fetch-Site, the Origin must match the Host", () => {
    expect(sameOrigin(h({ origin: "https://cozytopia.app", host: "cozytopia.app" }))).toBe(true);
    expect(sameOrigin(h({ origin: "https://evil.example", host: "cozytopia.app" }))).toBe(false);
    expect(sameOrigin(h({ host: "cozytopia.app" }))).toBe(false);
  });
});

test("clientIp reads Vercel's headers", () => {
  expect(clientIp(h({ "x-real-ip": "1.2.3.4" }))).toBe("1.2.3.4");
  expect(clientIp(h({ "x-forwarded-for": "5.6.7.8, 10.0.0.1" }))).toBe("5.6.7.8");
});

describe("createRateLimiter", () => {
  test("allows up to the limit in a window, then refuses until it closes", () => {
    const rl = createRateLimiter(3, 1000);
    expect([0, 1, 2, 3].map((t) => rl.allow("a", t))).toEqual([true, true, true, false]);
    expect(rl.allow("b", 10)).toBe(true);
    expect(rl.allow("a", 1000)).toBe(true);
  });
});

describe("roomGatewayKey", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("reads AI_GATEWAY_ROOM_API_KEY first", () => {
    vi.stubEnv("AI_GATEWAY_ROOM_API_KEY", "room");
    vi.stubEnv("AI_GATEWAY_API_KEY", "old");
    expect(roomGatewayKey()).toBe("room");
  });

  it("falls back to the old name", () => {
    vi.stubEnv("AI_GATEWAY_ROOM_API_KEY", "");
    vi.stubEnv("AI_GATEWAY_API_KEY", "old");
    expect(roomGatewayKey()).toBe("old");
  });
});
