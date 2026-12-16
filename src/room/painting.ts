/**
 * Painting a Generated Still from the page: one paint (POST /api/paint) per
 * Scene words at a time, opening a stored Still (GET /api/stills/<id>), and
 * what the room shows meanwhile (the Veil) and after (a toast).
 *
 * The program is the single record of a painted room: once a paint answers,
 * its id goes into `ids` (by Scene words), and the page writes it back into
 * the program (see `withStillIds`). A failed look change asks the page to put
 * the previous Still back (`restore`).
 */

import { create } from "zustand";
import type { StillRecord } from "@/scenes/store";
import { roomTraceSession } from "./traceSession";
import { paintedAsset, paintedIn, placeholderOf, type PaintedStill } from "./painted";
import { preloadAsset, preloadStill, withMasks } from "./stills";

export type Painted = Omit<PaintedStill, "name">;

/** How a paint ended. "off": this server can't paint (no gateway key, as on a preview). */
export type PaintOutcome = { kind: "painted"; id: string; record: StillRecord } | { kind: "refused" } | { kind: "fallback" } | { kind: "resting" } | { kind: "off" };

/** What a toast after a paint offers. */
export interface PaintToast {
  kind: "fallback" | "refused" | "resting";
  words: string;
  /** Paint again: the Still to put back into the program first (after a failed look change), else just repaint `words`. */
  again: Painted | null;
}

export interface PaintState {
  /** The Veil over the room while `words` paint, from `since` (ms, performance clock). */
  veil: { words: string; since: number } | null;
  toast: PaintToast | null;
  /** Painted ids by Scene words, written back into the program. */
  ids: Record<string, string>;
  /** Put this Still back into the program in place of the one whose words are `words`. */
  restore: { words: string; to: Painted } | null;
  /** Scene words whose paint didn't come back this request: they show their fallback until Paint again. */
  failed: Record<string, true>;
  /** Bumped by Paint again, by Scene words. */
  nonce: Record<string, number>;
  /** Paints are resting (a limit or budget is spent): Paint again stays hidden until a paint succeeds. */
  resting: boolean;
}

export const usePaintStore = create<PaintState>(() => ({ veil: null, toast: null, ids: {}, restore: null, failed: {}, nonce: {}, resting: false }));

const records = new Map<string, StillRecord>();
const painting = new Map<string, Promise<PaintOutcome>>();

/** Paint a Generated Still from Scene words. Concurrent asks for the same words share one paint. */
export function requestPaint(words: string): Promise<PaintOutcome> {
  let p = painting.get(words);
  if (!p) {
    p = paint(words).finally(() => painting.delete(words));
    painting.set(words, p);
  }
  return p;
}

async function paint(words: string): Promise<PaintOutcome> {
  let res: Response;
  try {
    res = await fetch("/api/paint", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ words, session: roomTraceSession() }),
    });
  } catch {
    return { kind: "fallback" };
  }
  if (res.status === 503) return { kind: "off" };
  const body = (await res.json().catch(() => null)) as { outcome?: string; id?: string; still?: StillRecord } | null;
  switch (body?.outcome) {
    case "painted":
      if (!body.id || !body.still) return { kind: "fallback" };
      records.set(body.id, body.still);
      usePaintStore.setState((s) => ({ ids: { ...s.ids, [words]: body.id! }, resting: false }));
      return { kind: "painted", id: body.id, record: body.still };
    case "refused":
      return { kind: "refused" };
    case "resting":
      usePaintStore.setState({ resting: true });
      return { kind: "resting" };
    default:
      // A refusal at the door (403, 413) paints nothing either way: the bundled Still.
      return { kind: "fallback" };
  }
}

export type OpenOutcome = { kind: "ok"; record: StillRecord } | { kind: "gone" } | { kind: "error" };

const opening = new Map<string, Promise<OpenOutcome>>();

/** Open a stored Still by id (which keeps it alive). "gone": it expired, so the room repaints. */
export function openStill(id: string): Promise<OpenOutcome> {
  const known = records.get(id);
  if (known) return Promise.resolve({ kind: "ok", record: known });
  let p = opening.get(id);
  if (!p) {
    p = open(id).finally(() => opening.delete(id));
    opening.set(id, p);
  }
  return p;
}

async function open(id: string): Promise<OpenOutcome> {
  try {
    const res = await fetch(`/api/stills/${encodeURIComponent(id)}`);
    if (res.status === 404) return { kind: "gone" };
    if (!res.ok) return { kind: "error" };
    const body = (await res.json()) as { still?: StillRecord };
    if (!body.still) return { kind: "error" };
    records.set(id, body.still);
    return { kind: "ok", record: body.still };
  } catch {
    return { kind: "error" };
  }
}

/** A Still's record that arrived some other way (an MCP host's tool result), so it's never fetched. */
export function primeRecord(id: string, record: StillRecord) {
  records.set(id, record);
}

/** A Still's record, when this page has already painted or opened it. */
export const knownRecord = (id: string): StillRecord | undefined => records.get(id);

/** This painted Still is written into the program now (its id is known for its words). */
export function rememberId(words: string, id: string) {
  if (usePaintStore.getState().ids[words] === id) return;
  usePaintStore.setState((s) => ({ ids: { ...s.ids, [words]: id } }));
}

/** An id that's gone from the store: its words paint again, never written back with it. */
export function forgetId(words: string, id: string) {
  records.delete(id);
  usePaintStore.setState((s) => {
    if (s.ids[words] !== id) return s;
    const ids = { ...s.ids };
    delete ids[words];
    return { ids };
  });
}

/** A new request to the Room model: Scene words that failed before get a fresh try, and no restore is pending. */
export function newRequest() {
  usePaintStore.setState({ failed: {}, restore: null, toast: null });
}

export function startVeil(words: string) {
  usePaintStore.setState({ veil: { words, since: performance.now() }, toast: null });
}

/** The Veil for `words` is done (it clears, or its room left). */
export function endVeil(words: string) {
  if (usePaintStore.getState().veil?.words === words) usePaintStore.setState({ veil: null });
}

/** A paint that didn't come back: show its toast, and don't paint these words again until Paint again. */
export function paintFailed(words: string, kind: PaintToast["kind"] | "off", again: Painted | null) {
  usePaintStore.setState((s) => ({
    failed: { ...s.failed, [words]: true },
    toast: kind === "off" ? s.toast : { kind, words, again },
  }));
}

/** Paint again, from a toast. */
export function paintAgain(t: PaintToast) {
  usePaintStore.setState((s) => {
    const failed = { ...s.failed };
    delete failed[t.words];
    // After a failed look change, the program shows the previous Still: put the new words back, and they paint.
    const restore = t.again ? { words: t.again.words, to: { words: t.words, fallback: t.again.fallback, id: null } } : null;
    return { failed, toast: null, restore, nonce: { ...s.nonce, [t.words]: (s.nonce[t.words] ?? 0) + 1 } };
  });
}

export const dismissPaintToast = () => usePaintStore.setState({ toast: null });

/**
 * Painting has stages the page can't see (the server answers once), so the
 * Veil's line follows their usual timing: the first go (~23 s), then a
 * re-mark and a repaint.
 */
const FIRST = [
  { label: "Reading your words", s: 2 },
  { label: "Painting", s: 12 },
  { label: "Finding the windows", s: 6 },
  { label: "Checking", s: 3 },
];
const AGAIN = [
  { label: "Finding the windows again", s: 9 },
  { label: "Checking", s: 3 },
  { label: "Painting it again", s: 22 },
  { label: "Finding the windows", s: 6 },
  { label: "Checking", s: 3 },
];
export const FIRST_GO_S = FIRST.reduce((a, b) => a + b.s, 0);

/** The Veil's stage line `elapsed` seconds into a paint, and whether it's past the first go ("One more go"). */
export function paintStage(elapsed: number): { stage: string; retry: boolean } {
  let acc = 0;
  const all = [...FIRST, ...AGAIN];
  for (const s of all) {
    acc += s.s;
    if (elapsed < acc) return { stage: s.label, retry: elapsed >= FIRST_GO_S };
  }
  return { stage: "Checking", retry: true };
}

/**
 * Fetch a room's Still before it mounts, as `preloadStill`: a painted room's
 * own picture when it has an id (opening it), else the bundled placeholder.
 * Resolves when it's ready, or after `timeoutMs`.
 */
export function preloadRoom(program: string, timeoutMs = 1500): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  const p = paintedIn(program);
  if (p?.id) {
    const id = p.id;
    const ready = openStill(id).then((r) => (r.kind === "ok" ? preloadAsset(withMasks(paintedAsset(r.record)), timeoutMs) : undefined));
    return Promise.race([ready, new Promise<void>((r) => setTimeout(r, timeoutMs))]);
  }
  const still = placeholderOf(program);
  return still ? preloadStill(still, timeoutMs) : Promise.resolve();
}
