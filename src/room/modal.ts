/**
 * A native `<dialog>` as a true modal while it's mounted: the browser keeps
 * Tab inside, makes the page behind inert, and turns Escape into `cancel`.
 * The dialog's own `onCancel` decides what Escape does (usually calls
 * `e.preventDefault()` and lets React state close it).
 */

import { useId, useLayoutEffect, type RefObject } from "react";
import { holdDrawing } from "./drawing";

/**
 * Opens `dialog` with showModal() on mount (when `on`), focusing `initial` if
 * given, else the browser's pick. Closes it on unmount while it's still in the
 * page, so the browser puts focus back on whatever opened it.
 *
 * `coversRoom`: its backdrop blurs the whole room, so the room holds still
 * underneath (its last frame, blurred once) until it closes.
 */
export function useModal(
  dialog: RefObject<HTMLDialogElement | null>,
  { on = true, initial, coversRoom = false }: { on?: boolean; initial?: RefObject<HTMLElement | null>; coversRoom?: boolean } = {},
): void {
  const id = useId();
  useLayoutEffect(() => {
    const d = dialog.current;
    if (!on || !d) return;
    d.showModal();
    initial?.current?.focus();
    if (coversRoom) holdDrawing(`covered:${id}`, true);
    return () => {
      if (coversRoom) holdDrawing(`covered:${id}`, false);
      d.close();
    };
  }, [dialog, on, initial, coversRoom, id]);
}
