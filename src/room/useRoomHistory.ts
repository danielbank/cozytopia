/**
 * Rooms you've left, for "Undo room change": the room on screen now, the
 * history of the ones before it, and the offer to go back after a new room.
 */

import { useEffect, useRef } from "react";
import { useRequest } from "@/room/board/request";
import { boardStore } from "@/room/board/store";
import { canUndoRoom, createRoomHistory, UNDO_ROOM_MS, type RoomHistory, type RoomSnapshot } from "./history";
import { loadRoom, saveRoom } from "./session";
import { vibeStore } from "./vibe";

/** The room on screen, as far as the page knows it (the rest of a snapshot is read as you leave). */
export type CurrentRoom = Omit<RoomSnapshot, "hand" | "slipText" | "saved" | "leftAt">;

/** The clock, for events and effects (never read during render). */
const now = () => Date.now();

export function useRoomHistory() {
  // Made once: useRef(createRoomHistory()) would build (and discard) a new history every render.
  const history = useRef<RoomHistory | null>(null);
  if (history.current === null) history.current = createRoomHistory();
  const currentRoom = useRef<CurrentRoom | null>(null);

  /** The room on screen now, as it would be restored. */
  const snapshotCurrent = (): RoomSnapshot | null => {
    const c = currentRoom.current;
    if (!c) return null;
    const live = c.kind === "live" ? loadRoom() : null;
    return {
      ...c,
      ...(live && live.generation === c.generation ? { delivered: live.delivered } : {}),
      hand: vibeStore.getState().hand,
      slipText: boardStore.getState().stickies.find((x) => x.kind === "vibe")?.text ?? "",
      saved: useRequest.getState().saved,
      leftAt: now(),
    };
  };

  /** Remember the room on screen, so the change about to happen can be undone. */
  const remember = () => {
    const snap = snapshotCurrent();
    if (snap) history.current!.push(snap);
    useRequest.getState().setUndoRoom(null);
    return snap;
  };

  /** A new room is coming: remember this one, and start the new one's settings fresh. */
  const leaveRoom = () => {
    const snap = remember();
    vibeStore.getState().applyChange({ kind: "new-room" });
    return snap;
  };

  // Keep the saved live room's hand settings current for "Continue your room".
  useEffect(
    () =>
      vibeStore.subscribe((st, prev) => {
        const c = currentRoom.current;
        if (st.hand === prev.hand || c?.kind !== "live") return;
        const r = loadRoom();
        if (r && r.generation === c.generation) saveRoom({ ...r, vibe: st.hand });
      }),
    [],
  );

  // Offer "Undo room change" for a while after a new room is built.
  const status = useRequest((r) => r.status);
  useEffect(() => {
    if (status.kind !== "built") return;
    const prev = history.current!.peek();
    if (!canUndoRoom(prev, status.at, now())) return;
    useRequest.getState().setUndoRoom({ title: prev!.title });
    const t = setTimeout(() => useRequest.getState().setUndoRoom(null), UNDO_ROOM_MS);
    return () => clearTimeout(t);
  }, [status]);

  /** The room now on screen (a quick scene, a saved room or a live one). */
  const setCurrentRoom = (room: CurrentRoom) => {
    currentRoom.current = room;
  };

  /** Take the last room left off the history: to go back to it, or because the change never happened. */
  const takeBack = () => history.current!.take();

  return { setCurrentRoom, remember, leaveRoom, takeBack };
}
