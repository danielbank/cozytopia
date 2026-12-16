/**
 * A painted room's Still on screen: what the Scene shows for its
 * `Painted(words, fallback, id)` statement.
 *
 * - With an id, it opens the stored Still (keeping it alive). Gone, it
 *   repaints from the words, behind the Veil; any other trouble shows the
 *   bundled fallback.
 * - Without one, it paints: the bundled fallback (or, on a look change, the
 *   painted Still already there) plays under the Veil, and the painted room
 *   swaps in when it's ready. Its id is then written back into the program.
 * - A paint that doesn't come back clears the Veil onto the fallback with a
 *   toast. A failed look change puts the previous painted Still back instead.
 */

import { useEffect, useRef } from "react";
import { paintedAsset } from "./painted";
import { endVeil, forgetId, openStill, paintFailed, rememberId, requestPaint, startVeil, usePaintStore, type Painted } from "./painting";
import { swapUnderVeil } from "./PaintVeil";
import { loadStill, preloadAsset, sceneOf, withMasks } from "./stills";
import { useRoomStore } from "./store";
import type { StillRecord } from "@/scenes/store";

export function usePaintedStill(p: Painted | null) {
  const setScene = useRoomStore((s) => s.setScene);
  /** The painted Still this Scene shows now: a new one in its place is a look change. */
  const shown = useRef<Painted | null>(null);
  const words = p?.words ?? null;
  const fallback = p?.fallback ?? null;
  const id = p?.id ?? null;
  const nonce = usePaintStore((s) => (words ? (s.nonce[words] ?? 0) : 0));

  useEffect(() => {
    if (words === null || fallback === null) return;
    let live = true;
    const bundled = () => {
      shown.current = null;
      setScene(sceneOf(loadStill(fallback)));
    };
    const show = async (still: Painted & { id: string }, record: StillRecord) => {
      const cur = shown.current;
      if (cur?.id === still.id && cur.words === still.words) {
        endVeil(still.words);
        return;
      }
      const asset = withMasks(paintedAsset(record));
      await preloadAsset(asset, 8000);
      if (!live) return;
      shown.current = still;
      rememberId(still.words, still.id);
      const scene = sceneOf(asset);
      if (usePaintStore.getState().veil?.words === still.words) await swapUnderVeil(() => setScene(scene), still.words);
      else setScene(scene);
    };

    void (async () => {
      if (id) {
        const r = await openStill(id);
        if (!live) return;
        if (r.kind === "ok") return show({ words, fallback, id }, r.record);
        if (r.kind === "error") return bundled();
        forgetId(words, id);
      }
      const before = shown.current;
      if (usePaintStore.getState().failed[words]) {
        if (!before) bundled();
        return;
      }
      // A first paint shows the bundled fallback under the Veil; a look change keeps the painted room there.
      if (!before) bundled();
      startVeil(words);
      const out = await requestPaint(words);
      if (out.kind === "painted") {
        // Its id is being written into the program: this Scene runs again with it, unless the program
        // couldn't take it (then it swaps in here).
        if (live) await show({ words, fallback, id: out.id }, out.record);
        return;
      }
      if (!live) return endVeil(words);
      paintFailed(words, out.kind, before);
      if (before) {
        // A failed look change: the previous painted Still goes back into the program, id and all.
        usePaintStore.setState({ restore: { words, to: before } });
      } else bundled();
      endVeil(words);
    })();
    return () => {
      live = false;
    };
  }, [words, fallback, id, nonce, setScene]);

  // The room leaves: its Veil goes with it.
  const veilWords = useRef(words);
  useEffect(() => {
    veilWords.current = words;
  }, [words]);
  useEffect(() => () => void (veilWords.current && endVeil(veilWords.current)), []);
}
