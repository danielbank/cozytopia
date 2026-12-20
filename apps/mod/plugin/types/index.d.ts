// What the "now playing" row reads: the player's latest `state` line.
export type CozyNow = {
  title: string | null;
  standard: string;
  key: string;
  bpm: number;
  chord: string | null;
  section: string | null;
  bar: number;
  bars: number;
  paused: boolean;
  stay: boolean;
  volume: number;
  lead: string | null;
  // PROTOTYPE (Jam): what the keyboard picture lights.
  keyPc: number;
  minor: boolean;
  chordTones: number[];
  jamming: boolean;
};

// PROTOTYPE (Jam): what carries over between Jams in a session.
export type CozyJamKeep = { voice: string; level: number };

// PROTOTYPE (Jam): the latched effects of the open Jam, and the last note.
export type CozyJamPlay = {
  octave: number;
  pedal: boolean;
  wobble: boolean;
  voice: string;
  level: number;
  lit: string;
};

// What every session's row shows of the machine's one player. off: none
// running. starting: launched, or up with the band not yet playing. on:
// playing. error: the player died or never started (message says why).
export type CozyStatus =
  { kind: "off" } | { kind: "starting"; since: number } | { kind: "on"; readyMs: number | null } | { kind: "error"; message: string };

declare module "claude-code" {
  interface PluginState {
    cozytopia: {
      now: CozyNow | null;
      status: CozyStatus;
      // PROTOTYPE (Jam): the sound and volume the next Jam starts with.
      jamKeep: CozyJamKeep;
      // PROTOTYPE (Jam): null while no Jam is open.
      jamPlay: CozyJamPlay | null;
      // This process's mark, appended to the session id it checks in with.
      instance: string;
    };
  }
}
