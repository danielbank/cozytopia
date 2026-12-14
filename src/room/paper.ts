/**
 * Sticky paper's colours, its seeded tilt, and the paper face as a style.
 * No components here, so the board model and delivery can use it too.
 */

import type { CSSProperties } from "react";

export const PAPER = {
  butter: { bg: "#fbefa0", ink: "#4a3f14", edge: "#efe08a" },
  mint: { bg: "#cdeec9", ink: "#24452a", edge: "#b8e0b3" },
  sky: { bg: "#cfe6f4", ink: "#1f3a4d", edge: "#b7d7eb" },
  blush: { bg: "#f6d3da", ink: "#57262f", edge: "#ecbcc6" },
  lavender: { bg: "#e1d6f3", ink: "#3a2d57", edge: "#cfc0ea" },
  peach: { bg: "#fbdcc1", ink: "#5a3417", edge: "#f2c7a2" },
} as const;
export type PaperColor = keyof typeof PAPER;
export const PAPER_COLORS = Object.keys(PAPER) as [PaperColor, ...PaperColor[]];

/** The pinned notes' papers: the stickies' colours plus a red that only the notes use (it isn't in the stickies' picker). */
const NOTE_PAPER = { ...PAPER, red: { bg: "#f4b4ae", ink: "#5c1a14", edge: "#eb9b93" } } as const;
export type NoteColor = keyof typeof NOTE_PAPER;

/** FNV-1a + murmur fmix → [0, 1). */
function hash01(s: string, salt = 0): number {
  let h = 0x811c9dc5 ^ salt;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Seeded tilt: |deg| in [0.5, 3], either direction, never level. */
export function tiltFor(seed: string): number {
  const mag = 0.5 + hash01(seed) * 2.5;
  return hash01(seed, 7) < 0.5 ? -mag : mag;
}

/** The paper face shared by Board stickies and streaming previews (so hand-off doesn't jump). */
export function paperStyle(color: NoteColor): CSSProperties {
  const paper = NOTE_PAPER[color] ?? PAPER.butter;
  return {
    color: paper.ink,
    backgroundColor: paper.bg,
    backgroundImage: [
      `linear-gradient(to bottom, ${paper.edge} 0, ${paper.edge} 14px, transparent 14px)`,
      "linear-gradient(135deg, transparent 0%, transparent 78%, rgba(0,0,0,0.07) 100%)",
      "radial-gradient(rgba(0,0,0,0.035) 1px, transparent 1px)",
    ].join(","),
    backgroundSize: "100% 100%, 100% 100%, 4px 4px",
    borderBottomRightRadius: "18px 6px",
  };
}
