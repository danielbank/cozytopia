/**
 * Band moments from the program: `Moment("solo")` and friends are one-off
 * events, not settings. A Moment statement fires once, and only when the
 * live stream on its way wrote it: a re-render, a later Patch that leaves it
 * in place, a resumed room or a Recorded stream never plays it again.
 */

import { createStore } from "zustand/vanilla";
import { useStore } from "zustand";
import type { MomentKind } from "@cozytopia/music/engine";
import { getEngine } from "./audio";

interface LiveStream {
  /** One per live request; null when nothing live is streaming in. */
  token: string | null;
  /** The statements that request has written so far. */
  names: ReadonlySet<string>;
}

/** `${token}:${statement}` of the moments the current request has played. */
const fired = new Set<string>();

const liveStream = createStore<LiveStream>(() => ({ token: null, names: new Set() }));

export function setLiveStream(token: string | null, names: ReadonlySet<string> = new Set()): void {
  const cur = liveStream.getState();
  if (cur.token === token && cur.names.size === names.size && [...names].every((n) => cur.names.has(n))) return;
  // Only the request on its way can fire moments: forget what earlier ones played.
  if (token !== cur.token) for (const k of fired) if (!token || !k.startsWith(`${token}:`)) fired.delete(k);
  liveStream.setState({ token, names });
}

export function useWrittenLive(statement: string | undefined): string | null {
  return useStore(liveStream, (s) => (statement && s.token && s.names.has(statement) ? s.token : null));
}

/** Play a moment the live stream `token` wrote, once. Returns whether it played. */
export function fireMoment(token: string, statement: string, kind: MomentKind, play = (k: MomentKind) => getEngine()?.moment(k)): boolean {
  const key = `${token}:${statement}`;
  if (fired.has(key)) return false;
  fired.add(key);
  play(kind);
  return true;
}
