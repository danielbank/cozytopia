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
  ['vibe', 'set the Vibe: a JSON patch for now'],
  ['status', 'what is playing now'],
  ['stats', 'CPU, memory and drift of the player'],
  ['stop', 'stop the music'],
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
  if (sub === 'vibe' && !arg) {
    const r = await send($, 'vibe-get')
    const v = r?.vibe
    const shown = v
      ? ['mood', 'bpm', 'colour', 'warmth', 'density', 'intensity', 'swing', 'bounce', 'leadVoice', 'keysTone']
          .map(k => `${k} ${typeof v[k] === 'number' ? +v[k].toFixed(2) : v[k]}`)
          .join(' · ')
      : 'unknown'
    return `Vibe: ${shown}. Set with a JSON patch, e.g. /cozy vibe {"colour":1} for jazzier changes (more tritone subs).`
  }
  if (sub === 'vibe') {
    try {
      line = JSON.stringify({ cmd: 'vibe', patch: JSON.parse(arg || '{}') })
    } catch {
      return 'For now /cozy vibe takes a JSON patch, e.g. /cozy vibe {"lead":"vibes"}. Presets are coming.'
    }
  }
  const r = await send($, line)
  if (!r) return 'The Station is still tuning in. Try again in a moment.'
  if (!r.ok) return `Station: ${r.error}`
  switch (sub) {
    case 'next': return '⏭ Next Song.'
    case 'pause': return r.paused ? '❚❚ Paused.' : '▶ Playing.'
    case 'play': return '▶ Playing.'
    case 'vol': return `Volume ${Math.round(r.volume * 100)}.`
    case 'stay': return r.stay ? 'Staying on this Song.' : 'Moving on after this Song.'
    case 'vibe': return 'Vibe set.'
  }
  return 'OK.'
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
