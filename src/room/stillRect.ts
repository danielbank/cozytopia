/**
 * Where the Still is drawn on screen (CSS pixels), so page chrome can point
 * at a spot in the room (a lamp). The Room canvas publishes it each frame;
 * null while no room is showing.
 */

export interface StillRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

let shown: StillRect | null = null;

export function setStillRect(r: StillRect | null): void {
  shown = r;
}

export function stillRect(): StillRect | null {
  return shown;
}
