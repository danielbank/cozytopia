/**
 * The room's one toast look, for every short message that floats over the
 * room (the Board's notices, the landing bar): a black pill like the top bar's
 * buttons. The corner radius is a pill's on one line and stays soft, not
 * lens-shaped, when a long message wraps.
 */

/** The surface: shape, colour, type. Layout (row or column) is the caller's. */
/** How long an Undo stays on offer after a change, anywhere in the room. */
export const UNDO_MS = 5000;

export const TOAST =
  "pointer-events-auto rounded-[22px] bg-stone-950/90 px-4 py-2 text-sm text-amber-50 shadow-xl backdrop-blur phone:backdrop-blur-none phone:px-3.5";

/** A toast's action (Undo, What changed?): amber words, a touch-sized target on a phone that doesn't make the pill taller. */
export const TOAST_ACTION =
  "min-h-8 rounded font-semibold text-amber-300 hover:underline focus-visible:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 pointer-coarse:-my-2 pointer-coarse:min-h-11";

/** Where a toast sits: above the bottom edge; on a phone, above the Radio bar (--radio-h) and the folded slip on it. */
export const TOAST_BOTTOM = "max(calc(env(safe-area-inset-bottom, 0px) + 5rem), calc(var(--radio-h, 0px) + 68px))";
