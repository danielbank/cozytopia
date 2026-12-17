// What the "now playing" row reads: the player's latest `state` line.
export type CozyNow = {
  title: string | null
  standard: string
  key: string
  bpm: number
  chord: string | null
  section: string | null
  bar: number
  bars: number
  paused: boolean
  stay: boolean
  volume: number
  lead: string | null
  // PROTOTYPE (Jam): what the keyboard picture lights.
  keyPc: number
  minor: boolean
  chordTones: number[]
  jamming: boolean
}

// PROTOTYPE (Jam): what carries over between Jams in a session.
export type CozyJamKeep = { voice: string; level: number }

// PROTOTYPE (Jam): the latched effects of the open Jam, and the last note.
export type CozyJamPlay = {
  octave: number
  pedal: boolean
  wobble: boolean
  voice: string
  level: number
  lit: string
}

// off: nothing running. starting: the player is up, the band isn't yet.
// on: playing. error: the player died or never started (message says why).
export type CozyStatus =
  | { kind: 'off' }
  | { kind: 'starting'; since: number }
  | { kind: 'on'; readyMs: number | null }
  | { kind: 'error'; message: string }

declare module 'claude-code' {
  interface PluginState {
    'cozy-station': {
      now: CozyNow | null
      status: CozyStatus
      // The person asked for music: a reload of the mod starts it again.
      wanted: boolean
      // PROTOTYPE (Jam): the sound and volume the next Jam starts with.
      jamKeep: CozyJamKeep
      // PROTOTYPE (Jam): null while no Jam is open.
      jamPlay: CozyJamPlay | null
    }
  }
}
