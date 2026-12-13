/**
 * What a new System does with the old Board's stickies. Every old note gives
 * the plan its open to-dos (into the Brain dump). A note that's nothing but
 * open to-dos is then folded in whole; any other note (the model's, or the
 * student's own with more in it than to-dos) is put away, off the wall but
 * never lost. A System's own stickies are rebuilt by the new one, and
 * untouched scene samples (temporary) are simply swept.
 */

import type { BoardSticky } from "@/room/board/model";

/** The student's own: written by them, or part of a System they built. */
export const isOwn = (s: Pick<BoardSticky, "origin" | "plan">) => s.origin === "user" || !!s.plan;

/** A note's unticked checklist lines, as written. */
export const openTodos = (text: string) => text.split("\n").filter((l) => /^\s*([-*+]|\d+[.)])\s+\[ \]\s+\S/.test(l));

/** Whether a note has anything in it besides open to-dos (a heading, words, a ticked item). */
const moreThanTodos = (text: string) => text.split("\n").some((l) => l.trim() !== "" && !openTodos(l).length);

/** The old stickies a System puts away rather than folding in: the model's notes, and the student's own that are more than to-dos. */
export function putAwayOf(old: readonly BoardSticky[]): BoardSticky[] {
  return old.filter((s) => s.kind === "study" && !s.temporary && !s.plan && s.text.trim() !== "" && (!isOwn(s) || moreThanTodos(s.text)));
}
