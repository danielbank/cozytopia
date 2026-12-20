/**
 * The Room model's scripted cases: new rooms and Patches, each with the
 * checks beyond validity that the request implies. Run by `npm run eval`
 * (suite "rooms") and by scripts/model-eval.ts.
 */

import type { BoardSticky } from "@cozytopia/room/board/model";

interface NewCase {
  id: string;
  kind: "new";
  request: string;
  /** Stills that fit (any is fine); empty = any known still. */
  stills?: string[];
  /** A check on the program beyond validity, e.g. "has a Timer". */
  check?: (program: string) => string | null;
  /** The request asks for something on the board, so 1–3 Stickies are right (otherwise none). */
  asksForStickies?: boolean;
}

interface PatchCase {
  id: string;
  kind: "patch";
  request: string;
  /** The base scene's id in RECORDED_SCENES. */
  base: string;
  /** Should the answer move to a different place (a whole new room)? */
  newRoom: boolean;
  check?: (patch: string, base: string, board: BoardSticky[]) => string | null;
}

export type Case = NewCase | PatchCase;

const has = (re: RegExp, why: string) => (p: string) => (re.test(p) ? null : why);

export const CASES: Case[] = [
  { id: "new-tokyo", kind: "new", request: "a rainy Tokyo apartment late at night, slow piano", stills: ["kachidoki-panoramic-nook"] },
  { id: "new-paris", kind: "new", request: "a little room in Paris on a rainy afternoon with a flute melody", stills: ["room-611-opera"] },
  { id: "new-maui", kind: "new", request: "a veranda in Maui at sunset with bossa nova", stills: ["hana-kai-veranda"] },
  { id: "new-sf-fog", kind: "new", request: "a foggy San Francisco morning with coffee", stills: ["sf-parlor-balcony"] },
  { id: "new-teahouse", kind: "new", request: "a quiet mountain teahouse with snow outside", stills: ["jiuzhaigou-tatami-parlor"] },
  { id: "new-treehouse", kind: "new", request: "a treehouse in a thunderstorm at night" },
  {
    id: "new-beach-hut",
    kind: "new",
    request: "a sunny beach hut, with a homework checklist",
    asksForStickies: true,
    check: has(/- \[ \]/, "no checklist"),
  },
  { id: "new-library", kind: "new", request: "a cozy library on a snowy evening, slow and quiet" },
  { id: "new-cabin", kind: "new", request: "a cabin in the woods with a crackling fireplace" },
  { id: "new-bedtime", kind: "new", request: "somewhere calm to read before bed" },
  {
    id: "study-maths",
    kind: "new",
    request: "a checklist for my maths homework",
    asksForStickies: true,
    check: has(/- \[ \]/, "no checklist"),
  },
  { id: "study-block", kind: "new", request: "a 25-minute study block", check: has(/=\s*Timer\(\s*25\b/, "no 25-minute Timer") },
  { id: "study-spanish", kind: "new", request: "help me revise for my Spanish vocab test in a cozy café", asksForStickies: true },
  {
    id: "patch-snow",
    kind: "patch",
    base: "rainy-tokyo-2am",
    newRoom: false,
    request: "make it snow",
    check: (p) => (/=\s*Snow\(/.test(p) ? null : "no Snow"),
  },
  {
    id: "patch-slower",
    kind: "patch",
    base: "rainy-tokyo-2am",
    newRoom: false,
    request: "slower and quieter",
    check: (p) => (/=\s*Track\(/.test(p) ? null : "Track not re-declared"),
  },
  {
    id: "patch-flute",
    kind: "patch",
    base: "kyiv-podil",
    newRoom: false,
    request: "add a flute",
    check: (p) => (/Player\(\s*"lead"\s*,\s*"flute"/.test(p) ? null : "no flute lead"),
  },
  {
    id: "patch-tick",
    kind: "patch",
    base: "rainy-tokyo-2am",
    newRoom: false,
    request: "tick the first item on my list",
    check: (p, _b, board) => {
      const id = board.find((s) => s.kind === "study")?.id;
      if (!id) return "base board has no study sticky to tick";
      return new RegExp(`Sticky\\(.*\\[x\\] Read chapter 4.*"${id}"\\s*\\)`).test(p) ? null : "first item not ticked in place";
    },
  },
  {
    id: "patch-clear",
    kind: "patch",
    base: "foggy-bay",
    newRoom: false,
    request: "clear my board",
    check: (p, _b, board) => {
      const ids = board.filter((s) => s.kind === "study").map((s) => s.id);
      const removed = /\bRemove\(\s*\[([^\]]*)\]/.exec(p)?.[1] ?? "";
      const missing = ids.filter((id) => !removed.includes(`"${id}"`));
      const timer = board.find((s) => s.kind === "timer")?.id;
      if (timer && removed.includes(timer)) return "removed the timer";
      return missing.length ? `didn't remove ${missing.join(", ")}` : null;
    },
  },
  {
    id: "patch-break",
    kind: "patch",
    base: "foggy-bay",
    newRoom: false,
    request: "add a 5 minute break timer",
    check: (p) => (/=\s*Timer\(\s*5\b/.test(p) ? null : "no 5-minute Timer"),
  },
  {
    id: "patch-night",
    kind: "patch",
    base: "snowy-teahouse",
    newRoom: false,
    request: "make it night and add drums",
    check: (p) => (/Player\(\s*"drums"/.test(p) ? null : "no drums"),
  },
  { id: "patch-paris", kind: "patch", base: "rainy-tokyo-2am", newRoom: true, request: "take me to a café in Paris instead" },
];
