/**
 * Moving the Welcome pad to a sticky from outside the pad (its own "next"
 * buttons, and the Lobby's region links). Kept apart from `WelcomePad.tsx` so
 * that file exports only components, and Fast Refresh can keep the pad's state.
 */

export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/**
 * Peel (or stick back) to the pad's sticky at `index`, then put focus on its
 * first control: the button that was pressed has gone inert with its sticky.
 */
export function peelTo(index: number, id: string) {
  const smooth = !window.matchMedia(REDUCED_MOTION_QUERY).matches;
  const top = index * window.innerHeight;
  const land = () => {
    document.querySelector(`[data-pad-sticky="${CSS.escape(id)}"]`)?.querySelector<HTMLElement>("button, input, textarea, [href]")?.focus({ preventScroll: true });
  };
  if (!smooth || Math.abs(window.scrollY - top) < 2) {
    window.scrollTo({ top });
    requestAnimationFrame(() => requestAnimationFrame(land));
    return;
  }
  // After the scroll settles, and React has made the new top sticky live.
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    window.removeEventListener("scrollend", finish);
    requestAnimationFrame(() => requestAnimationFrame(land));
  };
  window.addEventListener("scrollend", finish);
  setTimeout(finish, 1200);
  window.scrollTo({ top, behavior: "smooth" });
}
