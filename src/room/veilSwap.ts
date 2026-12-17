/**
 * Putting the painted room in under the Veil: the veiled room's last frame is
 * held over the canvas while the painted room loads, then crossfades away and
 * the Veil clears. `PaintVeil` draws the held frame from `useVeilFrame`.
 */

import { create } from "zustand";
import { REDUCED_MOTION_QUERY } from "./media";
import { endVeil } from "./painting";

export const VEIL = "blur(18px) saturate(0.55) brightness(0.62)";
/** The veiled frame's crossfade to the painted room. */
export const SWAP_MS = 900;

export const reducedMotion = () => typeof matchMedia !== "undefined" && matchMedia(REDUCED_MOTION_QUERY).matches;
export const roomCanvas = () => (typeof document === "undefined" ? null : document.querySelector<HTMLCanvasElement>("canvas[data-room-canvas]"));

/** The veiled room's last frame, over the painted room while it crossfades away. */
export const useVeilFrame = create<{ src: string | null; going: boolean }>(() => ({ src: null, going: false }));

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Put the painted room in under the Veil: the veiled frame crossfades to it,
 * then the Veil clears. With reduced motion, the room is simply there.
 */
export async function swapUnderVeil(apply: () => void, words: string): Promise<void> {
  if (reducedMotion()) {
    apply();
    endVeil(words);
    return;
  }
  let src: string | null = null;
  try {
    src = roomCanvas()?.toDataURL("image/jpeg", 0.9) ?? null;
  } catch {
    // A canvas that can't be read: no crossfade.
  }
  if (src) useVeilFrame.setState({ src, going: false });
  apply();
  // The canvas loads the decoded Still and draws it before the frame over it goes.
  await wait(350);
  useVeilFrame.setState({ going: true });
  await wait(SWAP_MS);
  useVeilFrame.setState({ src: null, going: false });
  endVeil(words);
}
