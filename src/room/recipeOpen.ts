/** The recipe drawer: whether it's open (remembered per browser), and moving focus into it. */

import { useEffect, useState } from "react";
import { readRecipeOpen, writeRecipeOpen } from "./recipe";

// --- Open or closed, remembered per browser ---------------------------------

const browserStorage = (): Storage | null => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

/** Whether the recipe drawer is open: `?judge=1`, or this browser's last choice. */
export function useRecipeOpen(): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(false);
  // Read after mount: storage and the URL aren't there during server rendering.
  useEffect(() => {
    const t = setTimeout(() => setOpen(readRecipeOpen(browserStorage(), window.location.search)));
    return () => clearTimeout(t);
  }, []);
  return [
    open,
    (next: boolean) => {
      setOpen(next);
      writeRecipeOpen(browserStorage(), next);
    },
  ];
}

/** The drawer's scrolling list of lines, which takes focus when it opens. */
export const RECIPE_LINES = "recipe-lines";

/** Move focus into the drawer once it has opened (only when someone opened it, never on page load). */
export function focusRecipe(): void {
  setTimeout(() => document.getElementById(RECIPE_LINES)?.focus({ preventScroll: true }), 40);
}
