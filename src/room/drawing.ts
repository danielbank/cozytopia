/**
 * Whether the Room's canvas may draw. Anything can hold it, for its own
 * reason: an Embedded Room replaced by a newer copy, or scrolled out of
 * view; a modal whose blurred backdrop covers the whole room (each with its
 * own `covered:` reason). It draws again once every hold is let go. While
 * held, the last frame stays on screen and nothing is drawn: the main thread
 * and the GPU are left to whatever is still playing (and a blurred backdrop
 * is blurred once, not again every frame).
 */

type Reason = "replaced" | "offscreen" | `covered:${string}`;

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
