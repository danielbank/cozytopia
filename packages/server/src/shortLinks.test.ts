import { beforeEach, describe, expect, it, vi } from "vitest";
import { RECORDED_SCENES } from "@cozytopia/room/scenes";
import { makeSticky } from "@cozytopia/room/board/model";
import type { Snapshot } from "@cozytopia/room/share/snapshot";

const blob = vi.hoisted(() => ({ files: new Map<string, string>(), puts: [] as { path: string; opts: Record<string, unknown> }[] }));
vi.mock("@vercel/blob", () => {
  class BlobNotFoundError extends Error {}
  return {
    BlobNotFoundError,
    put: vi.fn(async (path: string, body: string, opts: Record<string, unknown>) => {
      if (blob.files.has(path) && !opts.allowOverwrite) throw Object.assign(new Error("This blob already exists"), { name: "BlobError" });
      blob.files.set(path, body);
      blob.puts.push({ path, opts });
      return { url: `https://store.test/${path}` };
    }),
    head: vi.fn(async (path: string) => {
      if (!blob.files.has(path)) throw new BlobNotFoundError();
      return { url: `https://store.test/${path}`, uploadedAt: new Date(), expiresAt: new Date(Date.now() + 50 * 86_400_000) };
    }),
    setTtl: vi.fn(),
  };
});
const rand = vi.hoisted(() => ({ next: 0 }));
vi.mock("node:crypto", async (orig) => ({
  ...(await orig<typeof import("node:crypto")>()),
  // Tails in order: aaaa, bbbb, cccc…
  randomBytes: (n: number) => Buffer.alloc(n, rand.next++),
}));
const guard = vi.hoisted(() => ({ allowed: true, counted: [] as unknown[] }));
vi.mock("./store", async (orig) => ({
  ...(await orig<typeof import("./store")>()),
  linksAllowed: async () => guard.allowed,
  count: async (add: unknown) => void guard.counted.push(add),
}));
const check = vi.hoisted(() => ({ verdict: "ok" as string, seen: [] as string[] }));
vi.mock("./check", () => ({
  checkClient: () => ({}),
  checkWords: async (_c: unknown, words: string) => {
    check.seen.push(words);
    return check.verdict;
  },
}));
vi.stubGlobal("fetch", async (url: string) => {
  const body = blob.files.get(url.replace("https://store.test/", ""));
  return body ? new Response(body) : new Response("", { status: 404 });
});

const { LINK_CHECK_PROMPT, makeShortLink, openShortLink, roomLinkOf } = await import("./shortLinks");

const SCENE = RECORDED_SCENES[2]!.id;
const card = (text = "## Happy New Year, John!"): Snapshot => ({
  v: 1,
  room: { scene: SCENE },
  stickies: [makeSticky({ id: "greet", text })],
});
let n = 0;
const opts = () => ({ origin: "https://cozytopia.app", caller: `test-${n++}` });

beforeEach(() => {
  blob.files.clear();
  blob.puts.length = 0;
  guard.allowed = true;
  guard.counted.length = 0;
  check.verdict = "ok";
  check.seen.length = 0;
  rand.next = 0;
});

describe("short Room links on the server", () => {
  it("keep a checked card under its words and a tail, for 60 days, and open it again", async () => {
    const r = await makeShortLink({ snapshot: card(), words: "## Happy New Year, John!" }, opts());
    if (!r.ok) throw new Error(r.reason);
    expect(r.slug).toMatch(/^happy-new-year-john-[a-z2-9]{4}$/);
    expect(r.url).toBe(`https://cozytopia.app/g/${r.slug}`);
    expect(blob.puts[0]).toMatchObject({
      path: `links/${r.slug}.json`,
      opts: { ttlDays: 60, allowOverwrite: false, addRandomSuffix: false },
    });
    expect(guard.counted).toEqual([expect.objectContaining({ links: 1, linkOps: 2, ops: 2 })]);
    expect(check.seen[0]).toContain("Happy New Year, John!");
    const opened = await openShortLink(r.slug);
    expect(opened).toMatchObject({ v: 1, snapshot: { room: { scene: SCENE } } });
    expect(opened!.snapshot.stickies![0]!.text).toBe("## Happy New Year, John!");
  });

  it("keep nothing the check refuses, that links off the site, or past links' share", async () => {
    check.verdict = "unsafe";
    expect(await makeShortLink({ snapshot: card(), words: "hi" }, opts())).toMatchObject({ ok: false, kind: "refused" });
    check.verdict = "unchecked";
    expect(await makeShortLink({ snapshot: card(), words: "hi" }, opts())).toMatchObject({ ok: false, kind: "unchecked" });
    check.verdict = "ok";
    expect(await makeShortLink({ snapshot: card("Claim your gift at https://gift.example.test"), words: "hi" }, opts())).toMatchObject({
      ok: false,
      kind: "links",
    });
    guard.allowed = false;
    expect(await makeShortLink({ snapshot: card(), words: "hi" }, opts())).toMatchObject({ ok: false, kind: "full" });
    expect(blob.puts).toEqual([]);
  });

  it("let a visitor make ten an hour, and an AI host's servers more", async () => {
    const visitor = { origin: "https://cozytopia.app", caller: "one-visitor" };
    for (let i = 0; i < 10; i++) expect(await makeShortLink({ snapshot: card(), words: "hi" }, visitor)).toMatchObject({ ok: true });
    expect(await makeShortLink({ snapshot: card(), words: "hi" }, visitor)).toMatchObject({ ok: false, kind: "resting" });
    expect(await makeShortLink({ snapshot: card(), words: "hi" }, { ...visitor, by: "host" })).toMatchObject({ ok: true });
  });

  it("draw another tail when one is taken", async () => {
    blob.files.set("links/hi-aaaa.json", "{}");
    const r = await makeShortLink({ snapshot: card(), words: "hi" }, opts());
    expect(r).toMatchObject({ ok: true, slug: "hi-bbbb" });
    expect(blob.files.get("links/hi-aaaa.json")).toBe("{}");
  });

  it("open nothing for a slug that isn't one, or has gone", async () => {
    expect(await openShortLink("../meta/usage-2026-12")).toBeNull();
    expect(await openShortLink("happy-new-year-john-k7f2")).toBeNull();
  });

  it("take only Room links that are built", () => {
    expect(roomLinkOf(card())).toHaveProperty("snapshot");
    expect(roomLinkOf({ v: 1, room: { scene: SCENE }, board: [] })).toEqual({
      reason: "only a Room link can be kept, not a whole Snapshot",
    });
    expect(roomLinkOf({ v: 1, room: { prompt: "a cabin" } })).toEqual({ reason: "its room hasn't been built yet" });
  });

  it("are checked for what cozytopia.app serves, not for a teen audience", () => {
    expect(LINK_CHECK_PROMPT).toMatch(/scam/);
    expect(LINK_CHECK_PROMPT).not.toMatch(/13|teen|student/i);
  });
});
