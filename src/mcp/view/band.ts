/**
 * One band at a time: every Room the host shows (an earlier reply, a newer
 * one) is its own frame on the same sandbox origin. Whenever this frame's band
 * starts or resumes, whether from the tap, the Radio, a key or the AI's
 * update_room, it tells the others, and they pause.
 */

import { getEngine } from "@cozytopia/room/audio";

const FRAME_ID = Math.random().toString(36).slice(2);
const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("cozytopia-band");

let watching = false;

/** Call once the engine exists: from then on, this frame announces every start and resume. */
export function watchBand(): void {
  const e = getEngine();
  if (!e || watching) return;
  watching = true;
  const audible = () => e.getState().playing && !e.getState().paused;
  let was = audible();
  if (was) channel?.postMessage({ playing: FRAME_ID });
  e.subscribe(() => {
    const now = audible();
    if (now && !was) channel?.postMessage({ playing: FRAME_ID });
    was = now;
  });
  channel?.addEventListener("message", (m: MessageEvent<{ playing?: string }>) => {
    if (!m.data?.playing || m.data.playing === FRAME_ID) return;
    if (audible()) e.pause();
  });
}
