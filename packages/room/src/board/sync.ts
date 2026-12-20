/**
 * Keeping the Board saved: load it once, save every change (debounced), and
 * follow other tabs.
 */

import { STORAGE_KEY } from "./model";
import { browserStorage, loadBoard, saveBoard } from "./persist";
import { startPutAwaySync } from "./putAway";
import { startTrash } from "./trash";
import { boardStore } from "./store";

const SAVE_DEBOUNCE_MS = 300;

let syncing = false;

/**
 * Load the saved Board once, then save every change (debounced) and follow
 * other tabs, for the life of the page. Idempotent. Call it as soon as the
 * page mounts, before anything writes to the Board (writes made before the
 * load would be overwritten by it).
 */
export function startBoardSync(): void {
  if (syncing || typeof window === "undefined") return;
  syncing = true;
  // The put-away pile is saved alongside the Board.
  startPutAwaySync();
  const loaded = loadBoard();
  if (loaded) boardStore.getState().hydrate(loaded);
  // After the load, so loading isn't taken for deleting.
  startTrash();
  let skipSave = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const save = () => {
    timer = null;
    const r = saveBoard(boardStore.getState().stickies);
    if (!r.ok) {
      boardStore
        .getState()
        .notify(
          r.reason === "too-big"
            ? "The board is too big to save. Trim or delete a sticky."
            : "Couldn't save: browser storage is unavailable.",
        );
    }
  };
  boardStore.subscribe((s, prev) => {
    if (s.stickies === prev.stickies) return;
    if (skipSave) {
      skipSave = false;
      return;
    }
    if (timer) clearTimeout(timer);
    timer = setTimeout(save, SAVE_DEBOUNCE_MS);
  });
  window.addEventListener("storage", (e) => {
    if (e.key !== null && e.key !== STORAGE_KEY) return;
    const list = loadBoard(browserStorage());
    if (!list) return;
    skipSave = true; // already in storage; don't echo it back
    boardStore.getState().hydrate(list);
  });
  // Don't lose a pending save when the tab goes away.
  window.addEventListener("pagehide", () => {
    if (!timer) return;
    clearTimeout(timer);
    save();
  });
}
