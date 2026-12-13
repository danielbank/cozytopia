/**
 * The page's side of sharing, both ways:
 *   - in: a Snapshot link's fragment is read (as the page opens, or when a
 *     link is pasted into this tab), cleared from the address bar, and handed
 *     to `onOpen`; with no link, a landing bar from before comes back.
 *   - out: Share writes the room on screen, from `source`.
 *
 * Call it after the Board has loaded, so a link's Undo keeps the Board that
 * was really there.
 */

import { useEffect, useEffectEvent } from "react";
import { boardStore } from "@/room/board/store";
import { localDate } from "@/room/board/countdown";
import { hasSnapshot, readFragment, readSnapshot, type Opened } from "./snapshot";
import { restoreLanding } from "./landing";
import { setRoomSource, type RoomSource } from "./current";

export function useShareLinks({ sceneIds, onOpen, source }: { sceneIds: readonly string[]; onOpen: (o: Opened) => void; source: () => RoomSource }): void {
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
      boardStore.getState().notify("That link couldn't be opened.");
      return;
    }
    onOpen(r.opened);
  });
  useEffect(() => {
    // A link pasted into this tab only changes the fragment.
    const onHash = () => {
      if (hasSnapshot(location.hash)) void openLink(location.hash);
    };
    const t = setTimeout(() => {
      if (hasSnapshot(location.hash)) onHash();
      else restoreLanding();
    });
    window.addEventListener("hashchange", onHash);
    return () => {
      clearTimeout(t);
      window.removeEventListener("hashchange", onHash);
    };
  }, []);

  const roomSource = useEffectEvent(source);
  useEffect(() => {
    setRoomSource(() => roomSource());
    return () => setRoomSource(null);
  }, []);
}
