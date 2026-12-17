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

import type { CozyNow, CozyStatus } from '../types'

const now = atom({ plugin: 'cozy-station', key: 'now' } as const, null)
const status = atom({ plugin: 'cozy-station', key: 'status' } as const, { kind: 'off' })
const wanted = atom({ plugin: 'cozy-station', key: 'wanted' } as const, false)

type $ = EngineInterface

const SUBCOMMANDS: [string, string][] = [
  ['next', 'skip to the next Song'],
  ['pause', 'pause or resume'],
  ['vol', 'volume, 0–100'],
  ['stay', 'keep playing this Song (toggle)'],
  ['vibe', 'a named Vibe (rainy, late-night, …) or your own words'],
  ['status', 'what is playing now'],
  ['stats', 'CPU, memory and drift of the player'],
  ['stop', 'stop the music'],
]

// The player's named Vibes (station/player/vibes.mjs, which checks them).
const VIBE_NAMES: [string, string][] = [
  ['rainy', 'minor quartet, piano and vibes, rain (the default)'],
  ['late-night', 'slow minor trio on Rhodes, brushes, crackle'],
  ['deep-focus', 'slow modal trio on a pad, little happens'],
  ['bossa', 'bossa on Rhodes and flute, a breeze'],
  ['sunny', 'bright major swing, Rhodes and flute'],
  ['fireside', 'major ballads, piano and vibes, a fire'],
]

const USAGE =
  '/cozy starts or stops the Station. ' +
  SUBCOMMANDS.map(([name, what]) => `/cozy ${name}: ${what}`).join(' · ')

// The child and its socket live for this module's life: a reload kills
// the child, and session.start starts it again if it was wanted.
let child: HookStream<ProcessSpawnChunk, ProcessSpawnResult> | null = null
let socket = ''
let stopping = false
let lastStats: Record<string, unknown> | null = null
const stderr: string[] = []

async function paths($: $) {
  // The repo holding the mod, or, when the mod is loaded through a link
  // from elsewhere, the session's working directory.
  let repo = `${$.plugin.root}/../..`
  if (!(await $.fs.exists(`${repo}/station/player/player.mjs`))) repo = await $.session.cwd()
  return {
    repo,
    player: `${repo}/station/player/player.mjs`,
    build: `${repo}/station/player/build.mjs`,
    engine: `${repo}/station/player/dist/engine.mjs`,
  }
}

async function start($: $): Promise<string> {
  if (child) return 'The Station is already playing.'
  const p = await paths($)
  await update($, wanted, () => true)
  await update($, status, (): CozyStatus => ({ kind: 'starting', since: Date.now() }))
  if (!(await $.fs.exists(p.engine))) {
    const built = await $.process.run(['node', p.build], { cwd: p.repo, timeoutMs: 120_000 })
    if (built.exitCode !== 0) {
      const message = `couldn't build the engine: ${built.stderr.trim().split('\n').pop()}`
      await update($, status, (): CozyStatus => ({ kind: 'error', message }))
      return `Station: ${message}`
    }
  }
  const tmp = (await $.env.get('TMPDIR')) ?? '/tmp/'
  const id = (await $.session.id()).slice(0, 8)
  socket = `${tmp.replace(/\/?$/, '/')}cozy-${id}.sock`
  stopping = false
  stderr.length = 0
  const stream = $.process.spawn({
    argv: ['node', p.player],
    cwd: p.repo,
    env: { STATION_SOCKET: socket, STATION_LOG: `${tmp.replace(/\/?$/, '/')}cozy-station.log` },
  })
  child = stream
  void pump($, stream)
  return '♪ Station on. Tuning in…'
}

async function pump($: $, stream: HookStream<ProcessSpawnChunk, ProcessSpawnResult>) {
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
  await update($, now, () => null)
  if (stopping) {
    await update($, status, (): CozyStatus => ({ kind: 'off' }))
    return
  }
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
  await update($, wanted, () => false)
  if (!child) {
    await update($, status, (): CozyStatus => ({ kind: 'off' }))
    return 'The Station is off.'
  }
  stopping = true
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
  if (sub === '') return child ? stop($) : start($)
  if (sub === 'start' || sub === 'play' && !child) return start($)
  if (sub === 'stop') return stop($)
  if (sub === 'help') return USAGE
  if (!SUBCOMMANDS.some(([name]) => name === sub) && sub !== 'play') return `Unknown: /cozy ${sub}. ${USAGE}`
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
  if (names.includes(name)) {
    const r = await send($, JSON.stringify({ cmd: 'vibe-name', name }))
    if (!r) return 'The Station is still tuning in. Try again in a moment.'
    if (!r.ok) return `Station: ${r.error}`
    const what = VIBE_NAMES.find(([n]) => n === name)![1]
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
    n.stay ? 'staying' : null,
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
    if (child) {
      stopping = true
      await send($, 'quit')
    }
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
