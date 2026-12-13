/**
 * The Radio's suggestion chips: the model writes each as
 * `Suggest(label, @ToAssistant("…"))`. A click reaches the Renderer's
 * `onAction` as a `continue_conversation` event whose message is the
 * request, which the page sends like one written on the request slip.
 */

import type { ActionEvent } from "@openuidev/react-lang";
import { create } from "zustand";
import { MAX_CHARS } from "./board/model";

/** The request a Renderer action asks for, or null if it isn't one. */
export function requestFromAction(e: ActionEvent): string | null {
  if (e.type !== "continue_conversation") return null;
  const text = (e.humanFriendlyMessage ?? "").trim();
  return text ? text.slice(0, MAX_CHARS) : null;
}

/** How many program Radios are on screen (the page draws a plain one when there are none). */
export const useRadio = create<{ mounted: number; add: (n: 1 | -1) => void }>((set) => ({
  mounted: 0,
  add: (n) => set((s) => ({ mounted: Math.max(0, s.mounted + n) })),
}));
