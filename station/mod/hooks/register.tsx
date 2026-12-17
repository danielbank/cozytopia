// PROTOTYPE (Station in Claude Code): `/cozy` plays the Track through the
// speakers while Claude works, and a "now playing" row sits above the prompt.
//
//   claude --plugin-dir station/mod
//
// The music runs in a Node child (station/player/player.mjs). A mod's child
// gets no stdin, so commands go to it as HTTP POSTs over a Unix socket, and
// its stdout (one JSON line per bar) feeds the row. A reload of this module
// kills the player; session.start starts it again when it was wanted.

import { atom, read, update } from 'claude-code'
import type {
  EngineInterface,
  HookStream,
  ProcessSpawnChunk,
  ProcessSpawnResult,
  Register,
} from 'claude-code'

import type { CozyJamKeep, CozyJamPlay, CozyNow, CozyStatus } from '../types'
import { VIBE_NAMES } from './vibe-names.mjs'

const now = atom({ plugin: 'cozy-station', key: 'now' } as const, null)
const status = atom({ plugin: 'cozy-station', key: 'status' } as const, { kind: 'off' })
const wanted = atom({ plugin: 'cozy-station', key: 'wanted' } as const, false)
const jamKeep = atom({ plugin: 'cozy-station', key: 'jamKeep' } as const, { voice: 'rhodes', level: 0.75 } as CozyJamKeep)
const jamPlay = atom({ plugin: 'cozy-station', key: 'jamPlay' } as const, null as CozyJamPlay | null)
const JAM_PANE = 'jam'

type $ = EngineInterface

const SUBCOMMANDS: [string, string][] = [
  ['next', 'skip to the next Song'],
  ['pause', 'pause or resume'],
  ['vol', 'volume, 0–100'],
  ['stay', 'keep playing this Song (toggle)'],
  ['vibe', 'a named Vibe (rainy, late-night, …) or your own words'],
  ['status', 'what is playing now'],
  ['stats', 'CPU, memory and drift of the player'],
  ['jam', 'play along from the keyboard'],
  ['stop', 'stop the music'],
]

const USAGE =
  '/cozy starts or stops the Station. ' +
  SUBCOMMANDS.map(([name, what]) => `/cozy ${name}: ${what}`).join(' · ')

// The child and its socket live for this module's life: a reload kills
// the child, and session.start starts it again if it was wanted.
let child: HookStream<ProcessSpawnChunk, ProcessSpawnResult> | null = null
let socket = ''
// Each start and each stop takes a new number. A start that was overtaken
// while it awaited (a stop, or another start) goes no further, and a player
// whose number is no longer current leaves the status to the newer one.
let gen = 0
let starting = false
let lastStats: Record<string, unknown> | null = null
const stderr: string[] = []

async function paths($: $) {
  // Only the repo holding the mod, never the session's working directory:
  // that could be any repo, and its station/player would run as node.
  const repo = `${$.plugin.root}/../..`
  if (!(await $.fs.exists(`${repo}/station/player/player.mjs`))) return null
  return {
    repo,
    player: `${repo}/station/player/player.mjs`,
    build: `${repo}/station/player/build.mjs`,
    engine: `${repo}/station/player/dist/engine.mjs`,
  }
}

async function start($: $): Promise<string> {
  if (child) return 'The Station is already playing.'
  if (starting) return 'The Station is tuning in…'
  starting = true
  try {
    return await startPlayer($, ++gen)
  } finally {
    starting = false
  }
}

async function startPlayer($: $, my: number): Promise<string> {
  const overtaken = () => my !== gen
  const p = await paths($)
  if (!p) {
    const message = `can't find station/player beside the mod at ${$.plugin.root}`
    await update($, status, (): CozyStatus => ({ kind: 'error', message }))
    return `Station: ${message}`
  }
  await update($, wanted, () => true)
  await update($, status, (): CozyStatus => ({ kind: 'starting', since: Date.now() }))
  if (!(await $.fs.exists(p.engine))) {
    const built = await $.process.run(['node', p.build], { cwd: p.repo, timeoutMs: 120_000 })
    if (overtaken()) return 'Station off.'
    if (built.exitCode !== 0) {
      const message = `couldn't build the engine: ${built.stderr.trim().split('\n').pop()}`
      await update($, status, (): CozyStatus => ({ kind: 'error', message }))
      return `Station: ${message}`
    }
  }
  const tmp = (await $.env.get('TMPDIR')) ?? '/tmp/'
  const id = (await $.session.id()).slice(0, 8)
  // Samples from the repo's own public/ when the mod runs from the repo: the
  // live site still serves .m4a files with the index at the end, which Node
  // can't decode (Dec 16: every sampled voice was silent from there).
  const local = (await $.fs.exists(`${p.repo}/public/instruments/piano/A2.m4a`)) ? { COZY_SAMPLES: `${p.repo}/public` } : ({} as Record<string, string>)
  if (overtaken()) return 'Station off.'
  socket = `${tmp.replace(/\/?$/, '/')}cozy-${id}.sock`
  stderr.length = 0
  const stream = $.process.spawn({
    argv: ['node', p.player],
    cwd: p.repo,
    env: { STATION_SOCKET: socket, STATION_LOG: `${tmp.replace(/\/?$/, '/')}cozy-station.log`, ...local },
  })
  child = stream
  void pump($, stream, my)
  return '♪ Station on. Tuning in…'
}

async function pump($: $, stream: HookStream<ProcessSpawnChunk, ProcessSpawnResult>, my: number) {
  let buffer = ''
  let ended: ProcessSpawnResult | null = null
  try {
    while (true) {
      const step = await stream.next()
      if (step.done) {
        ended = step.value
        break
      }
      const { stream: pipe, text } = step.value
      if (pipe === 'stderr') {
        stderr.push(...text.split('\n').filter(Boolean))
        stderr.splice(0, Math.max(0, stderr.length - 20))
        continue
      }
      buffer += text
      let nl: number
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl)
        buffer = buffer.slice(nl + 1)
        await onLine($, line)
      }
    }
  } catch (err) {
    stderr.push(String((err as Error)?.message ?? err))
  }
  if (child === stream) child = null
  // Stopped on purpose (stop() has set the status), or a newer player owns it.
  if (my !== gen) return
  await update($, now, () => null)
  const why = ended ? (ended.signal ?? `exit ${ended.code}`) : 'lost'
  const last = stderr.filter(l => !l.includes('listening on')).slice(-1)[0] ?? ''
  const message = `the player stopped (${why})${last ? `: ${last}` : ''}`
  await update($, status, (): CozyStatus => ({ kind: 'error', message }))
  $.ui.toast(`Station: ${message}`)
}

async function onLine($: $, line: string) {
  let msg: Record<string, any>
  try {
    msg = JSON.parse(line)
  } catch {
    return
  }
  if (msg.type === 'state') {
    const next: CozyNow = {
      title: msg.title,
      standard: msg.standard,
      key: msg.key,
      bpm: msg.bpm,
      chord: msg.chord,
      section: msg.section,
      bar: msg.bar,
      bars: msg.bars,
      paused: msg.paused,
      stay: msg.stay,
      volume: msg.volume,
      lead: msg.lead,
      keyPc: msg.keyPc ?? 0,
      minor: !!msg.minor,
      chordTones: Array.isArray(msg.chordTones) ? msg.chordTones : [],
      jamming: !!msg.jamming,
    }
    await update($, now, () => next)
    const s = await read($, status)
    if (s.kind === 'starting') await update($, status, (): CozyStatus => ({ kind: 'on', readyMs: Date.now() - s.since }))
  } else if (msg.type === 'ready') {
    const s = await read($, status)
    if (s.kind === 'starting') await update($, status, (): CozyStatus => ({ kind: 'on', readyMs: Date.now() - s.since }))
  } else if (msg.type === 'stats') {
    lastStats = msg
  }
}

async function send($: $, line: string): Promise<Record<string, any> | null> {
  if (!child) return null
  try {
    const res = await $.http.fetch('http://station/', { method: 'POST', body: line, socketPath: socket })
    return JSON.parse(res.text)
  } catch {
    return null
  }
}

async function stop($: $): Promise<string> {
  // A start still awaiting sees the new number and goes no further.
  const wasStarting = starting
  gen++
  await update($, wanted, () => false)
  await update($, status, (): CozyStatus => ({ kind: 'off' }))
  await update($, now, () => null)
  if (!child) return wasStarting ? 'Station off.' : 'The Station is off.'
  const stream = child
  await send($, 'quit')
  // Give it a moment to close the AudioContext, then make sure.
  $.clock.after(1500, () => {
    if (child === stream) void stream.return(undefined as never)
  })
  return 'Station off.'
}

async function run($: $, args: string): Promise<string> {
  const [sub = '', ...rest] = args.trim().split(/\s+/)
  const arg = rest.join(' ')
  if (sub === '') return child || starting ? stop($) : start($)
  if (sub === 'start' || sub === 'play' && !child) return start($)
  if (sub === 'stop') return stop($)
  if (sub === 'help') return USAGE
  if (!SUBCOMMANDS.some(([name]) => name === sub) && sub !== 'play') return `Unknown: /cozy ${sub}. ${USAGE}`
  if (sub === 'jam') return jam($)
  if (!child) return 'The Station is off. /cozy starts it.'

  if (sub === 'status') {
    const n = await read($, now)
    return n ? `♪ ${n.paused ? '❚❚' : '▶'} ${nowParts(n).join(' · ')}` : 'Tuning in…'
  }
  if (sub === 'stats') {
    await send($, 'stats')
    await $.clock.sleep(200)
    const t = lastStats as any
    if (!t) return 'No stats yet.'
    const src = t.samples ?? {}
    return (
      `Station: ${t.minutes} min · CPU ${t.cpu}% of a core · ${t.rssMB} MB · drift ${t.driftMs} ms · ` +
      `render load ${t.load?.avg} (peak ${t.load?.peak}) · ${t.load?.underrunSeconds} underrun s · ` +
      `samples ${src.network ?? 0} downloaded, ${src.cache ?? 0} cached, ${src.disk ?? 0} local`
    )
  }
  let line = sub
  if (sub === 'pause') line = 'toggle'
  if (sub === 'vol') {
    const n = Number(arg)
    if (!arg || !Number.isFinite(n)) {
      const s = await read($, now)
      return `Volume ${Math.round((s?.volume ?? 0) * 100)}. /cozy vol <0–100> sets it.`
    }
    line = `vol ${Math.max(0, Math.min(100, n))}`
  }
  if (sub === 'vibe') return vibe($, arg)
  const r = await send($, line)
  if (!r) return 'The Station is still tuning in. Try again in a moment.'
  if (!r.ok) return `Station: ${r.error}`
  switch (sub) {
    case 'next': return '⏭ Next Song.'
    case 'pause': return r.paused ? '❚❚ Paused.' : '▶ Playing.'
    case 'play': return '▶ Playing.'
    case 'vol': return `Volume ${Math.round(r.volume * 100)}.`
    case 'stay': return r.stay ? 'Staying on this Song.' : 'Moving on after this Song.'
  }
  return 'OK.'
}

// --- /cozy jam (PROTOTYPE) --------------------------------------------------

// The highest event number played from the keyboard surface: a post carries
// the last few, and only newer ones are played.
let jamSeen = 0
let jamTiming: { sent: number; lags: number[] } = { sent: 0, lags: [] }

async function jam($: $): Promise<string> {
  if (!child) {
    await start($)
    // Wait for the band (the first start downloads samples).
    for (let i = 0; i < 60; i++) {
      if ((await read($, status)).kind !== 'starting') break
      await $.clock.sleep(500)
    }
  }
  const s = await read($, status)
  if (s.kind !== 'on') return s.kind === 'error' ? `Station: ${s.message}` : 'The Station is still tuning in. Try /cozy jam again in a moment.'
  const keep = await read($, jamKeep)
  jamSeen = 0
  jamTiming = { sent: 0, lags: [] }
  jamLast = { key: '', at: 0 }
  await update($, jamPlay, (): CozyJamPlay => ({ octave: 0, pedal: false, wobble: false, voice: keep.voice, level: keep.level, lit: '' }))
  const r = await send($, JSON.stringify({ cmd: 'jam', on: true, patch: { voice: keep.voice, level: keep.level, pedal: false, wobble: false } }))
  if (!r?.ok) {
    await update($, jamPlay, () => null)
    return `Station: ${r?.error ?? 'no answer from the player'}`
  }
  if (Array.isArray(r.voices) && r.voices.length) jamVoices = r.voices.map(String)
  const opened = await $.ui.open({ id: JAM_PANE, title: 'Jam', focus: true, closeOnEscape: true, rows: 12 })
  if (!opened.isPlaced) {
    // No pane, so no ui.close to end the Jam: end it here.
    await jamEnd($)
    return `Couldn't open the Jam: ${opened.reason}`
  }
  jamOpen = true
  return '♪ Jam on: type at the prompt to play (a is the tonic). The Lead lays out and the band stays on this Song. Escape leaves.'
}

async function jamEnd($: $) {
  jamOpen = false
  // After any keys still in line, so none lands once the Jam is over.
  const st = await inJamLine(async () => {
    await update($, jamPlay, () => null)
    if (!child) return null
    // Turning the Jam off leaves its tally alone (only turning it on resets it),
    // so the two asks can go out together.
    const [, st] = await Promise.all([send($, JSON.stringify({ cmd: 'jam', on: false })), send($, 'jam-stats')])
    return st
  })
  const t = st?.jamStats
  if (t?.notes) $.ui.toast(`Jam over: ${t.notes} notes, a press reached the player in ${t.arriveMedianMs} ms (median), ${t.arriveMaxMs} ms at worst.`)
}

// The surface forwards the keys it gets after a click, numbered: a post
// carries the last few, and only newer ones are played.
async function onJamPost($: $, data: unknown) {
  const keys = (data as { keys?: unknown })?.keys
  if (!Array.isArray(keys)) return
  for (const k of keys as Record<string, any>[]) {
    if (typeof k?.seq !== 'number' || k.seq <= jamSeen || typeof k.key !== 'string') continue
    jamSeen = k.seq
    await jamKey($, k.key, !!k.shift)
  }
}

// Semitones above the tonic, as on a piano: white keys on the home row,
// black keys on the row above, each between the white key to its left
// (an index into JAM_WHITE) and the next. `a` is the Song's tonic. The
// keyboard picture gets these as props, so it draws the keys that sound.
const JAM_WHITE: [string, number][] = [
  ['a', 0], ['s', 2], ['d', 4], ['f', 5], ['g', 7], ['h', 9], ['j', 11], ['k', 12], ['l', 14], [';', 16], ["'", 17],
]
const JAM_BLACK: [string, number, number][] = [
  ['q', -1, -1], ['w', 1, 0], ['e', 3, 1], ['t', 6, 3], ['y', 8, 4], ['u', 10, 5], ['o', 13, 7], ['p', 15, 8],
]
const JAM_OFFSET = new Map<string, number>([...JAM_WHITE, ...JAM_BLACK.map(([k, semis]) => [k, semis] as [string, number])])
const JAM_SHIFTED: Record<string, string> = { ':': ';', '"': "'" }
// The player names its voices when the Jam starts (src/music/jam.ts).
let jamVoices = ['rhodes', 'piano', 'vibes', 'harp']
// The player drops notes outside the piano's range (station/player/player.mjs).
const MIDI_LOW = 24
const MIDI_HIGH = 108
let jamOpen = false
let jamLast = { key: '', at: 0 }

// Keys are played one at a time, in the order they came, each send awaited:
// a press reads and writes the latched state whole, and the player gets the
// pedal before the note after it.
let jamLine: Promise<unknown> = Promise.resolve()
function inJamLine<T>(job: () => Promise<T>): Promise<T> {
  const done = jamLine.then(job)
  jamLine = done.catch(() => {})
  return done
}

// One key of the Jam, from the prompt or the clicked surface. A terminal
// sends presses only, never releases, so every effect is latched: n/m step
// the octave, space the pedal, x the wobble, z the sound, , and . the volume.
// Shift+note plays that note an octave up. False: not a Jam key.
function jamKey($: $, raw: string, shiftHeld: boolean): Promise<boolean> {
  const t = Date.now()
  return inJamLine(() => playJamKey($, raw, shiftHeld, t))
}

async function playJamKey($: $, raw: string, shiftHeld: boolean, t: number): Promise<boolean> {
  const [s, n] = await Promise.all([read($, jamPlay), read($, now)])
  if (!s || !n) return false
  const key = raw === 'space' ? ' ' : raw
  const lower = JAM_SHIFTED[key] ?? key.toLowerCase()
  const shifted = shiftHeld || key !== lower
  const set = (patch: Partial<CozyJamPlay>) => update($, jamPlay, p => (p ? { ...p, ...patch } : p))

  const semis = JAM_OFFSET.get(lower)
  if (semis !== undefined) {
    // A held key repeats every ~30 ms: one press, not a machine gun.
    const repeat = lower === jamLast.key && t - jamLast.at < 60
    jamLast = { key: lower, at: t }
    if (repeat) return true
    const base = 60 - ((12 - n.keyPc) % 12)
    let midi = base + semis + 12 * s.octave + (shifted ? 12 : 0)
    // Past the piano's ends, the same note an octave in: what lights sounds.
    while (midi > MIDI_HIGH) midi -= 12
    while (midi < MIDI_LOW) midi += 12
    await send($, JSON.stringify({ cmd: 'notes', midi: [midi], sent: t }))
    await set({ lit: lower })
    return true
  }
  const jamSet = async (patch: Partial<CozyJamPlay>) => {
    await send($, JSON.stringify({ cmd: 'jam-set', patch }))
    await set(patch)
    if (patch.voice !== undefined || patch.level !== undefined) {
      await update($, jamKeep, k => ({ voice: patch.voice ?? k.voice, level: patch.level ?? k.level }))
    }
  }
  switch (lower) {
    case 'n': await set({ octave: Math.max(-2, s.octave - 1) }); return true
    case 'm': await set({ octave: Math.min(2, s.octave + 1) }); return true
    case ' ': await jamSet({ pedal: !s.pedal }); return true
    case 'x': await jamSet({ wobble: !s.wobble }); return true
    case 'z': await jamSet({ voice: jamVoices[(jamVoices.indexOf(s.voice) + 1) % jamVoices.length]! }); return true
    case ',':
    case '.': {
      const level = Math.round(Math.max(0, Math.min(1, s.level + (lower === '.' ? 0.1 : -0.1))) * 10) / 10
      await jamSet({ level })
      return true
    }
  }
  return false
}

// --- /cozy vibe ------------------------------------------------------------

const vibeLabel = (label: { name: string; words: string[] } | undefined) =>
  label ? [label.name, ...label.words].join(' + ') : 'unknown'

const fmt = (v: unknown) => (typeof v === 'number' ? String(+v.toFixed(2)) : v === null ? 'none' : String(v))

/** One line naming what changed, in the glossary's words. */
function describeChanges(changes: { key: string; from: unknown; to: unknown }[], titles: Record<string, string>): string {
  const NAMES: Record<string, string> = {
    standard: 'Standard', bpm: 'tempo', colour: 'Colour', density: 'Busy-ness', focus: 'Focus', warmth: 'warmth',
    keysTone: 'keys', leadVoice: 'Lead', bassSound: 'bass', laidBack: 'laid-back', leadTalk: 'Lead talk',
    leadRoam: 'Lead roam', room: 'room', kit: 'kit',
  }
  return changes
    .map(({ key, from, to }) => {
      const [k, part] = key.split('.')
      if (k === 'parts') return `${part} ${to ? 'in' : 'out'}`
      const name = part ? `${part}${k === 'mix' ? ' level' : ''}` : (NAMES[k ?? ''] ?? k)
      if (k === 'standard') return `Standard → ${titles[String(to)] ?? to} (next)`
      return `${name} ${fmt(from)} → ${fmt(to)}`
    })
    .join(', ')
}

const VIBE_SYSTEM = `You steer a Station: a small lo-fi jazz band (keys, bass, drums and a Lead) playing jazz Standards, with ambience beds, while someone works.
The listener says in their own words how they want the music to change. Turn that into changes to the band's settings.

Answer with one JSON object and nothing else:
{"summary": "<2-5 lower-case words naming the change>", "patch": {<only the settings that change>}}

- Change what the words ask for, plus whatever goes with it musically; leave everything else as it is.
- Make the musical leap: "more tritone substitutions" or "jazzier chords" raise colour; "simpler chords" lowers it; "calmer" or "less going on" raises focus and lowers intensity; "more energy" does the opposite; "darker" lowers warmth; "no drums" sets parts.drums false; "add a fire" raises beds.fireplace.
- Be decisive: a request for "more" of something moves its setting clearly (about a third of its range or more), not a token amount.
- Keep numbers inside each setting's range. Name a Standard by its id. For parts, mix and beds give an object with only the keys that change.
- If the words aren't about the music, answer {"summary": "", "patch": {}, "note": "<one short sentence>"}.`

function vibePrompt(info: Record<string, any>, words: string): string {
  const range = (spec: any): string =>
    spec.kind === 'number' ? `${spec.min}–${spec.max}${spec.int ? ', whole' : ''}`
    : spec.kind === 'enum' ? spec.values.join(' | ')
    : spec.kind === 'boolean' ? 'true | false'
    : spec.kind === 'key' ? '0–11 or null'
    : spec.kind === 'standard' ? 'a Standard id from the list below'
    : ''
  const lines = Object.entries(info.settings as Record<string, any>).map(([k, spec]) =>
    spec.kind === 'group'
      ? `- ${k} {${spec.keys.join(', ')}} (each ${range(spec.item)}): ${spec.item.what}. Now: ${JSON.stringify(info.current[k])}`
      : `- ${k} (${range(spec)}): ${spec.what}. Now: ${JSON.stringify(info.current[k])}`,
  )
  const standards = (info.standards as any[]).map(t => `- ${t.id}: ${t.title} (${t.mood}, ${t.feel})`)
  return `Settings:\n${lines.join('\n')}\n\nStandards:\n${standards.join('\n')}\n\nThe listener says: ${words}`
}

function parseReply(text: string): { summary?: string; patch?: Record<string, unknown>; note?: string } | null {
  const a = text.indexOf('{')
  const b = text.lastIndexOf('}')
  if (a < 0 || b <= a) return null
  try {
    return JSON.parse(text.slice(a, b + 1))
  } catch {
    return null
  }
}

async function vibe($: $, arg: string): Promise<string> {
  const names = VIBE_NAMES.map(([n]) => n)
  if (!arg) {
    const r = await send($, 'vibe-get')
    if (!r) return 'The Station is still tuning in. Try again in a moment.'
    return `Vibe: ${vibeLabel(r.label)}. Names: ${names.join(', ')}. Or say what you want: /cozy vibe more tritone substitutions`
  }
  const name = arg.trim().toLowerCase().replace(/\s+/g, '-')
  const named = VIBE_NAMES.find(([n]) => n === name)
  if (named) {
    const r = await send($, JSON.stringify({ cmd: 'vibe-name', name }))
    if (!r) return 'The Station is still tuning in. Try again in a moment.'
    if (!r.ok) return `Station: ${r.error}`
    const what = named[1]
    return `♪ Vibe: ${name} (${what}). The new Standard plays next; the rest is heard within a bar or two.`
  }
  const info = await send($, 'vibe-info')
  if (!info?.settings) return 'The Station is still tuning in. Try again in a moment.'
  const titles: Record<string, string> = Object.fromEntries((info.standards as any[]).map(t => [t.id, t.title]))

  // A JSON patch, by hand (undocumented).
  if (arg.trim().startsWith('{')) {
    let patch: unknown
    try {
      patch = JSON.parse(arg)
    } catch {
      return "That JSON doesn't parse."
    }
    const r = await send($, JSON.stringify({ cmd: 'vibe', patch }))
    if (!r?.ok) return `Station: ${r?.error ?? 'no answer'}`
    return r.changes.length ? `♪ ${describeChanges(r.changes, titles)}.` : 'Nothing changed.'
  }

  // Anything else: the listener's own words, read by Haiku.
  const reply = await $.model.complete({
    model: 'haiku',
    system: VIBE_SYSTEM,
    prompt: vibePrompt(info, arg),
    maxTokens: 800,
    timeoutMs: 30_000,
  })
  if (!reply.isAnswered) return `Couldn't read that (${reply.reason}). Nothing changed. Names: ${names.join(', ')}.`
  const answer = parseReply(reply.text)
  if (!answer) return `Couldn't read that: the model didn't answer with settings. Nothing changed.`
  if (!answer.patch || !Object.keys(answer.patch).length) return `${answer.note ?? 'Nothing to change.'} Names: ${names.join(', ')}.`
  const words = (answer.summary || arg).trim()
  const r = await send($, JSON.stringify({ cmd: 'vibe', patch: answer.patch, words }))
  if (!r) return 'The Station stopped answering. Nothing changed.'
  if (!r.ok) return `Couldn't apply that (${r.error}). Nothing changed.`
  if (!r.changes.length) return `Already there (${words}).`
  return `♪ ${words}: ${describeChanges(r.changes, titles)}.`
}

function nowParts(n: CozyNow): string[] {
  return [
    n.title ?? n.standard,
    n.title ? `on ${n.standard}` : null,
    `${n.key}, ${n.bpm} BPM`,
    n.chord,
    `bar ${n.bar}/${n.bars}`,
    n.jamming ? 'jamming' : n.stay ? 'staying' : null,
    `vol ${Math.round(n.volume * 100)}`,
  ].filter((p): p is string => Boolean(p))
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    try {
      await $.command.register({
        name: 'cozy',
        description: 'Play lo-fi beats while Claude works (start/stop, next, pause, vol, stay, vibe)',
        argumentHint: '[next|pause|vol N|stay|vibe|stop]',
        immediate: true,
      })
    } catch (err) {
      $.ui.log(`/cozy is taken: ${String((err as Error)?.message ?? err)}`, { to: 'debug' })
    }
    // A reload of this module killed the old player: start again if wanted.
    if (await read($, wanted)) void start($)
    return started
  })

  on('session.end', async ($, e, next) => {
    gen++
    if (child) await send($, 'quit')
    await update($, status, (): CozyStatus => ({ kind: 'off' }))
    await update($, now, () => null)
    return next(e)
  })

  on('command.run', { command: 'cozy' }, async ($, e) => ({ text: await run($, e.args) }))

  on('prompt.autocomplete', async ($, e, next) => {
    const below = await next(e)
    if (e.text.startsWith('/cozy vibe ') && e.start === 11) {
      const names = VIBE_NAMES.filter(([name]) => name.startsWith(e.token)).map(([name, what]) => ({ text: name, description: what }))
      return { suggestions: [...below.suggestions, ...names] }
    }
    if (!e.text.startsWith('/cozy ') || e.start !== 6) return below
    const mine = SUBCOMMANDS.filter(([name]) => name.startsWith(e.token)).map(([name, what]) => ({
      text: name,
      description: what,
    }))
    return { suggestions: [...below.suggestions, ...mine] }
  })

  on('ui.render', { component: 'Pane', requestId: JAM_PANE }, async ($, e) => {
    const { Box, Text, Client } = $.ui.resolve(e) as any
    const [n, play] = await Promise.all([read($, now), read($, jamPlay)])
    if (!n || !play) return <Text dimColor>Tuning in…</Text>
    return (
      <Box flexDirection="column">
        <Client
          key="keys"
          module="./jam-surface.tsx"
          props={{
            keyPc: n.keyPc,
            minor: n.minor,
            chordTones: n.chordTones,
            chord: n.chord,
            keyName: n.key,
            jamming: n.jamming,
            white: JAM_WHITE,
            black: JAM_BLACK,
            ...play,
          }}
        />
      </Box>
    )
  })

  // While the Jam is open, keys typed at the prompt play: no click needed.
  // Every printable key is kept out of the box, so it stays empty and
  // Escape there closes the Jam.
  on('prompt.edit', async ($, e, next) => {
    const k = e.key
    if (!jamOpen || !k || k.ctrl || (k as any).meta || [...k.key].length !== 1 && k.key !== 'space') return next(e)
    await jamKey($, k.key, !!k.shift)
    return { text: e.text, cursor: e.cursor }
  })

  on('ui.message', async ($, e, next) => {
    if (e.requestId === JAM_PANE) await onJamPost($, e.data)
    return next(e)
  })

  on('ui.close', async ($, e, next) => {
    const closed = await next(e)
    if (e.id === JAM_PANE) await jamEnd($)
    return closed
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const s = await read($, status)
    if (s.kind === 'off') return next(e)
    const n = await read($, now)
    const { Box, Text } = $.ui.resolve(e)
    let row
    if (s.kind === 'error') {
      row = (
        <Text color="warning" wrap="truncate-end">
          ♪ Station stopped: {s.message} · /cozy to restart
        </Text>
      )
    } else if (s.kind === 'starting' || !n) {
      row = (
        <Text dimColor wrap="truncate-end">
          ♪ Tuning in… (the first start downloads samples)
        </Text>
      )
    } else {
      const parts = nowParts(n)
      row = (
        <Text wrap="truncate-end">
          <Text color="claude">♪ {n.paused ? '❚❚' : '▶'} </Text>
          <Text dimColor>{parts.join(' · ')}</Text>
        </Text>
      )
    }
    const below = await next(e)
    return (
      <Box flexDirection="column">
        {below}
        <Box>{row}</Box>
      </Box>
    )
  })
}
