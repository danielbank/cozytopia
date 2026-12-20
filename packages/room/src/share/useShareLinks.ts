/**
 * The page's side of sharing, both ways:
 *   - in: a Snapshot link's fragment is read (as the page opens, or when a
 *     link is pasted into this tab), cleared from the address bar, and handed
 *     to `onOpen`; with no link, a landing bar from before comes back.
 *   - out: Share writes the room on screen, from `source`.
 *
 * A Room link with stickies is kept for this tab until a Room starts (its
 * stickies land as its Room does), so a reload before then opens it again
 * instead of losing them.
 *
 * Call it after the Board has loaded, so a link's Undo keeps the Board that
 * was really there.
 */

import { useEffect, useEffectEvent } from "react";
import { boardStore } from "../board/store";
import { localDate } from "../board/countdown";
import { hasSnapshot, readFragment, readSnapshot, type Opened } from "./snapshot";
import { restoreLanding } from "./landing";
import { setRoomSource, type RoomSource } from "./current";

/** This tab's Room link whose Room hasn't started yet (its fragment). */
const OPENING = "cozytopia.openingLink";

function keepOpening(hash: string | null): void {
  try {
    if (hash) sessionStorage.setItem(OPENING, hash);
    else sessionStorage.removeItem(OPENING);
  } catch {
    // No session storage: a reload just doesn't reopen it.
  }
}

/** The student left (Home) before a Room link's Room started: a reload doesn't bring it back. */
export const forgetOpeningLink = () => keepOpening(null);

function openingLink(): string | null {
  try {
    return sessionStorage.getItem(OPENING);
  } catch {
    return null;
  }
}

export function useShareLinks({
  sceneIds,
  onOpen,
  source,
}: {
  sceneIds: readonly string[];
  onOpen: (o: Opened) => void;
  source: () => RoomSource;
}): void {
  /** A link's fragment: read once, then cleared from the address bar. */
  const openLink = useEffectEvent(async (hash: string) => {
    history.replaceState(null, "", `${location.pathname}${location.search}`);
    const r = readSnapshot(await readFragment(hash), {
      today: localDate(new Date()),
      now: Date.now(),
      sceneIds,
      defaultScene: sceneIds[0]!,
    });
    if (!r.ok) {
      keepOpening(null);
      boardStore.getState().notify("That link couldn't be opened.");
      return;
    }
    keepOpening(r.opened.stickies?.length ? hash : null);
    onOpen(r.opened);
  });
  useEffect(() => {
    // A link pasted into this tab only changes the fragment.
    const onHash = () => {
      if (hasSnapshot(location.hash)) void openLink(location.hash);
    };
    const t = setTimeout(() => {
      const opening = openingLink();
      if (hasSnapshot(location.hash)) onHash();
      else if (opening && hasSnapshot(opening)) void openLink(opening);
      else restoreLanding();
    });
    window.addEventListener("hashchange", onHash);
    // Any Room starting settles it: the link's own (its stickies have landed) or one that took over.
    const stop = boardStore.subscribe((b, prev) => {
      if (b.room && b.room !== prev.room) keepOpening(null);
    });
    return () => {
      clearTimeout(t);
      window.removeEventListener("hashchange", onHash);
      stop();
    };
  }, []);

  const roomSource = useEffectEvent(source);
  useEffect(() => {
    setRoomSource(() => roomSource());
    return () => setRoomSource(null);
  }, []);
}
