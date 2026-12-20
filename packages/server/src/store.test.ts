import { describe, expect, it } from "vitest";
import { isStillId, linksUnderGuard, MAX_TTL_DAYS, newStillId, ttlAfterOpen, ttlOps, underGuard, writeOps } from "./store";

const DAY = 86_400_000;
const now = Date.UTC(2027, 0, 1);

describe("Still ids", () => {
  it("are 22 URL-safe characters, different each time", () => {
    const a = newStillId();
    expect(a).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(isStillId(a)).toBe(true);
    expect(newStillId()).not.toBe(a);
  });

  it("refuse paths and anything else", () => {
    for (const bad of ["", "../../meta/usage-2027-01", "a".repeat(21), "a".repeat(23), "abc/defghijklmnopqrstuv", 7])
      expect(isStillId(bad)).toBe(false);
  });
});

describe("ttlAfterOpen", () => {
  it("leaves a Still alone while 30 days or more remain", () => {
    expect(ttlAfterOpen(new Date(now - 10 * DAY), new Date(now + 50 * DAY), now)).toBeNull();
    expect(ttlAfterOpen(new Date(now - 30 * DAY), new Date(now + 30 * DAY), now)).toBeNull();
  });

  it("pushes the expiry 60 days out, counted from upload", () => {
    expect(ttlAfterOpen(new Date(now - 40 * DAY), new Date(now + 20 * DAY), now)).toEqual({ setTtl: 100 });
  });

  it("re-writes a Still past Blob's longest TTL", () => {
    expect(ttlAfterOpen(new Date(now - (MAX_TTL_DAYS - 20) * DAY), new Date(now + 20 * DAY), now)).toEqual({ rewrite: true });
  });

  it("gives a blob with no TTL one", () => {
    expect(ttlAfterOpen(new Date(now - 2 * DAY), undefined, now)).toEqual({ setTtl: 62 });
  });
});

describe("the quota guard", () => {
  const q = { ops: 2000, bytes: 1_000_000_000 };
  const zero = { stills: 0, bytes: 0, ops: 0, links: 0, linkOps: 0 };
  const DAY = "2026-12-17";

  it("prices writes and TTL changes as Blob bills them", () => {
    expect(writeOps(60)).toBe(2);
    expect(ttlOps(100)).toBe(2);
  });

  it("allows paints under 80% of Advanced Operations less links' share, counting the next paint's own", () => {
    expect(underGuard({ ...zero, ops: 1270 }, zero, q)).toBe(true);
    expect(underGuard({ ...zero, ops: 1276 }, zero, q)).toBe(false);
  });

  it("gives short Room links their own share, so neither starves the other", () => {
    // Links have spent their whole share: paints still have all of theirs.
    expect(underGuard({ ...zero, ops: 1590, linkOps: 320 }, zero, q)).toBe(true);
    expect(linksUnderGuard({ ...zero, ops: 1590, linkOps: 320 }, zero, DAY, q)).toBe(false);
    // Paints have spent all of theirs: links still have theirs.
    expect(linksUnderGuard({ ...zero, ops: 1280 }, zero, DAY, q)).toBe(true);
    expect(underGuard({ ...zero, ops: 1280 }, zero, q)).toBe(false);
    expect(linksUnderGuard({ ...zero, ops: 1598, linkOps: 300 }, zero, DAY, q)).toBe(false);
  });

  it("keeps the whole store under its guard, whatever links' opens have spent past their share", () => {
    expect(underGuard({ ...zero, ops: 1597, linkOps: 400 }, zero, q)).toBe(false);
  });

  it("spends at most a tenth of links' month in one day", () => {
    // Links' share is 320 operations, 3 a link: 32 a day is 10 links.
    expect(linksUnderGuard({ ...zero, linkDay: DAY, linksToday: 9 }, zero, DAY, q)).toBe(true);
    expect(linksUnderGuard({ ...zero, linkDay: DAY, linksToday: 10 }, zero, DAY, q)).toBe(false);
    // Yesterday's count starts over.
    expect(linksUnderGuard({ ...zero, linkDay: "2026-12-16", linksToday: 10 }, zero, DAY, q)).toBe(true);
  });

  it("stops at 80% of storage across this month and last", () => {
    expect(underGuard({ ...zero, bytes: 500_000_000 }, { ...zero, bytes: 290_000_000 }, q)).toBe(true);
    expect(underGuard({ ...zero, bytes: 500_000_000 }, { ...zero, bytes: 300_000_000 }, q)).toBe(false);
  });
});
