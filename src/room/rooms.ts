/**
 * Designer-delivered rooms: one folder per room under `public/rooms/<id>/`
 * with a `room.json` manifest, or a scene bundle (`scene-config.json`, with
 * an optional `room.json` beside it for what the bundle lacks). See the
 * designer brief for the format.
 */

import type { LampSpec } from "./throw";

/**
 * A Lamp in the room's files: a name and a point, and optionally its
 * Fixture, Bulb (or the old `kind`), Throw, shade and tint. What's missing
 * comes from the Fixture's usual Throw.
 */
export interface ManifestLamp extends LampSpec {
  name: string;
}

export interface RoomManifest {
  name: string;
  /** The real or imagined place this room looks out on (the designer's choice). */
  place?: string;
  /** The place's IANA time zone (e.g. "Asia/Tokyo"), so the room's light follows its own clock. */
  timezone?: string;
  /** Roughly how high up the room is. */
  vantage?: "street" | "mid-rise" | "high-rise" | "ground";
  /**
   * Two-layer ({room, view}), single-image with a B/W mask ({still, mask}),
   * or a still whose glass is given as `windows` polygons ({still}).
   */
  files: { room: string; view: string } | { still: string; mask?: string };
  /** Window glass as polygons of [x, y] fractions (instead of a mask image). */
  windows?: [number, number][][];
  /**
   * Which of the `windows` are glass, where rain beads and runs. Absent:
   * every window is glass. A bundle's open-air panes (a veranda's open bay)
   * are left out: weather shows through them, but nothing clings.
   */
  glass?: [number, number][][];
  /** Things that do something on their own, like a teacup that steams. */
  props?: { name: string; x: number; y: number; kind: "steam" }[];
  /** Lamps, positions as fractions of the image (0–1 from the top-left). */
  lamps?: ManifestLamp[];
  /** Optional: where floor light would land, as one polygon of fractions. */
  floor?: [number, number][];
  /**
   * How many stars its clear night sky shows, 0–1: a big city's glow leaves
   * a few (0.1), a remote valley or a dark-sky town shows hundreds (0.9).
   */
  stars?: number;
  /**
   * What the Still's own image already shows in its Sky: a look and how much
   * of it is cloud, 0–1. Drawn weather never contradicts it.
   */
  paintedSky?: { look: "clear" | "cloudy" | "hazy" | "sunset" | "night" | "none"; cloud: number };
  /**
   * Where open sky shows through the Windows, as polygons of [x, y]
   * fractions filled even-odd (a ring inside another is a hole, like a flag).
   * Only meaningful where it overlaps the glass. Absent: no stars or clouds.
   */
  sky?: [number, number][][];
  /** The vibe card. */
  vibe?: { name: string; words: string[]; colors: string[]; music: string };
}

export interface RoomEntry {
  id: string;
  manifest: RoomManifest | null;
  /** Problems found while reading the folder (shown in the preview). */
  problems: string[];
  /** Public URLs for the files, when present. */
  urls: { still?: string; mask?: string; view?: string };
  /** The still's pixel size, when it could be read (window polygons become a mask of this shape). */
  size?: [number, number];
}
