/**
 * Whether the Room's canvas may draw. Anything can hold it, for its own
 * reason (an Embedded Room replaced by a newer copy, or scrolled out of
 * view); it draws again once every hold is let go. While held, the last
 * frame stays on screen and nothing is drawn: the main thread and the GPU
 * are left to whatever is still playing.
 */

type Reason = "replaced" | "offscreen";

const holds = new Set<Reason>();
const listeners = new Set<() => void>();

export const drawingHeld = () => holds.size > 0;

export function holdDrawing(reason: Reason, on: boolean): void {
  const was = drawingHeld();
  if (on) holds.add(reason);
  else holds.delete(reason);
  if (drawingHeld() !== was) for (const fn of listeners) fn();
}

export function onDrawingChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
