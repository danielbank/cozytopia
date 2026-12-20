// What a Painted Still is to the Room: its Marking (where the windows, sky,
// lamps and cup are on the plate) and the record kept beside the image. The
// server marks and stores Stills (scenes/); the Room only reads them.

type Pt = [number, number];
export type Poly = Pt[];

export interface Marking {
  windows: { poly: Poly; open?: boolean; snapped?: number }[];
  paintedSky?: { look: string; cloud: number };
  sky?: Poly[];
  lamps: { name?: string; fixture: string; emitter: Pt; aim?: Pt; shade?: Poly }[];
  cup: Pt | null;
  /** Objects standing in front of the glass (a chair, a café table), outlined on a re-mark; kept dry like a shade. */
  front?: Poly[];
}

/** What `still.json` holds: everything the Room canvas needs beside the image. */
export interface StillRecord {
  v: 1;
  /** The plate's public URL. */
  image: string;
  size: [number, number];
  /** Windows (snapped, with `front` outlines), Painted sky, Sky, Lamps and the cup, as fractions. */
  marking: Marking;
  /** How many stars its clear night shows, 0–1 (the brief's). */
  stars: number;
}
