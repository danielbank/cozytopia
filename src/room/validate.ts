/**
 * Whether a room program is a valid Room: it parses to a `Room` root with no
 * unresolved refs and no validation errors. The eval suite scores with it, and
 * the route records it on each room's span.
 *
 * It reads the room language from roomSchema.json (written by `npm run
 * prompts`, checked current by a test) rather than from the library, which is
 * a client module the route can't call.
 */

import { createParser, type LibraryJSONSchema } from "@openuidev/lang-core";
import schema from "./roomSchema.json";

const parser = createParser(schema as unknown as LibraryJSONSchema);

export interface Validity {
  ok: boolean;
  problems: string[];
  /** Statements nothing refers to (the suite's softer checks read these). */
  orphaned: string[];
}

export function validateRoom(program: string): Validity {
  const problems: string[] = [];
  let orphaned: string[] = [];
  try {
    const r = parser.parse(program);
    orphaned = r.meta.orphaned;
    if (!r.root) problems.push("no root");
    else if (r.root.typeName !== "Room") problems.push(`root is ${r.root.typeName}`);
    if (r.meta.incomplete) problems.push("incomplete");
    if (r.meta.unresolved.length) problems.push(`unresolved: ${r.meta.unresolved.join(", ")}`);
    for (const e of r.meta.errors) problems.push(`${e.statementId ?? e.component}: ${e.message.split("\n")[0]}`);
  } catch (e) {
    problems.push(`threw: ${(e as Error).message}`);
  }
  return { ok: problems.length === 0, problems, orphaned };
}

/**
 * A problem's kind, without the names in it: "no room" (no Room root, cut
 * short, or unreadable), "unresolved" (a ref to nothing) or "invalid" (a
 * statement the language rejects).
 */
export function problemKind(problem: string): "no room" | "unresolved" | "invalid" {
  if (/^(no root|root is |incomplete|threw:)/.test(problem)) return "no room";
  if (problem.startsWith("unresolved:")) return "unresolved";
  return "invalid";
}

/** What the page does to a streamed answer: drop a code fence. */
export const unfenceRoom = (s: string) => s.replace(/^\s*```[a-z]*\n?/i, "").replace(/```\s*$/, "");
