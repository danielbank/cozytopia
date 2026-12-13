/**
 * A native `<dialog>` as a true modal while it's mounted: the browser keeps
 * Tab inside, makes the page behind inert, and turns Escape into `cancel`.
 * The dialog's own `onCancel` decides what Escape does (usually calls
 * `e.preventDefault()` and lets React state close it).
 */

import { useLayoutEffect, type RefObject } from "react";

/**
 * Opens `dialog` with showModal() on mount (when `on`), focusing `initial` if
 * given, else the browser's pick. Closes it on unmount while it's still in the
 * page, so the browser puts focus back on whatever opened it.
 */
export function useModal(dialog: RefObject<HTMLDialogElement | null>, { on = true, initial }: { on?: boolean; initial?: RefObject<HTMLElement | null> } = {}): void {
  useLayoutEffect(() => {
    const d = dialog.current;
    if (!on || !d) return;
    d.showModal();
    initial?.current?.focus();
    return () => d.close();
  }, [dialog, on, initial]);
}
