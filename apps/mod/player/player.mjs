// The Station player: plays the Track through the speakers from Node.
//
//   pnpm run station:player            # samples from the live site, cached
//   COZY_SAMPLES=../web/public pnpm run station:player   # samples from a local folder
//
// stdin: one command per line, JSON ({"cmd":"next"}, {"cmd":"vol","value":40},
// {"cmd":"vibe","patch":{...}}) or plain words (next, pause, play, toggle,
// vol 40, stay, stats, quit). {"cmd":"vibe-name","name":"bossa"} puts on a
// named Vibe; {"cmd":"vibe","patch":{...},"words":"…"} changes the playing one
// (checked against vibes.mjs); vibe-get and vibe-info answer what's set and
// what can be. The Vibe is remembered between runs. stdout: one JSON line per bar ({"type":"state"})
// and per minute ({"type":"stats"}). Logs go to stderr.
//
// STATION_SOCKET=<path>: the machine's one Station. Take commands as HTTP
// POSTs over that Unix socket (the body is one command line, as on stdin) and
// answer GET /state (long-polled) with the band's state. Every request is a
// session checking in (when it names one in x-cozy-session); quit when the
// last one says `bye`, or about 10 s after the last check-in. If another live
// player already holds the socket, quit at once. That's how every Claude Code
// session's mod in apps/mod/plugin shares one band. STATION_VERSION is reported
// in /state, so a newer mod can replace an older player. launch.mjs starts
// one detached, so it outlives the Claude Code session that started it.

// --- Shims, before Tone is imported -------------------------------------
import "node-web-audio-api/polyfill.js";
import { mkdir, readFile, rename, rm, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { appendFileSync, statSync, writeFileSync } from "node:fs";
import { DEFAULT_NAME, NAMED_VIBES, SETTINGS, changes, checkPatch, settable } from "./vibes.mjs";

const SOURCE = process.env.COZY_SAMPLES ?? "https://cozytopia.app";
const VERSION = process.env.STATION_VERSION ?? "dev";
// Samples are cached per source host, and each cached one is checked against
// the site (by its ETag) about once a day, after the band is playing: a sample
// changed on the site arrives on a later start, whatever the plugin version.
const CACHE_ROOT = join(homedir(), "Library/Caches/cozytopia/station-samples");
// Where earlier players kept them (per host, then per version): cleared once.
const OLD_CACHE = join(homedir(), "Library/Caches/cozytopia/samples");
const CHECK_MS = 24 * 60 * 60 * 1000;
const isUrl = /^https?:\/\//.test(SOURCE);
// STATION_LOG=<path>: also append every log line to that file, timestamped.
const LOG = process.env.STATION_LOG;
const log = (...a) => {
  console.error("[station]", ...a);
  if (LOG) appendFileSync(LOG, `${new Date().toISOString()} pid ${process.pid} ${a.join(" ")}\n`);
};
log("starting", process.env.STATION_SILENT ? "(silent)" : "(speakers)");
// A mistyped COZY_SAMPLES (e.g. "https://") would otherwise throw inside every
// sample fetch and leave the Track silent: stop here and say why.
const readHost = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
};
const sourceHost = isUrl ? readHost(SOURCE) : null;
if (isUrl && !sourceHost) {
  log(`COZY_SAMPLES is not a valid URL: ${JSON.stringify(SOURCE)}`);
  process.exit(1);
}
const CACHE = isUrl ? join(CACHE_ROOT, sourceHost.replace(/[^\w.-]/g, "_")) : null;

const realFetch = globalThis.fetch;
const fetched = { disk: 0, cache: 0, network: 0 };
// The engine asks for /instruments/… and /ambience/…: read them from a
// local folder, or from the site through a disk cache.
globalThis.fetch = async (url, init) => {
  const path = String(url);
  if (!path.startsWith("/")) return realFetch(url, init);
  if (!isUrl) {
    fetched.disk++;
    return new Response(await readFile(join(resolve(SOURCE), path)));
  }
  const cached = join(CACHE, path);
  try {
    const body = await readFile(cached);
    fetched.cache++;
    toCheck.push(path);
    return new Response(body);
  } catch {}
  const res = await realFetch(SOURCE + path, init);
  if (!res.ok) return res;
  const body = Buffer.from(await res.arrayBuffer());
  await keep(path, body, res.headers).catch((e) => log("couldn't cache", path, e.message));
  fetched.network++;
  return new Response(body);
};
// A sample and what the site said of it. Each is written beside its place and
// renamed in, so a player quitting mid-write never leaves half a file cached.
const metaOf = (cached) => `${cached}.meta.json`;
async function keep(path, body, headers) {
  const cached = join(CACHE, path);
  await mkdir(dirname(cached), { recursive: true });
  const meta = { etag: headers.get("etag"), lastModified: headers.get("last-modified"), checked: Date.now() };
  const tmp = `${cached}.${process.pid}.tmp`;
  await writeFile(tmp, body);
  await rename(tmp, cached);
  await writeFile(`${tmp}m`, JSON.stringify(meta));
  await rename(`${tmp}m`, metaOf(cached));
}
// Samples served from the cache, checked against the site once the band plays.
const toCheck = [];
async function checkCached() {
  let changed = 0;
  for (const path of toCheck.splice(0)) {
    if (quitting) return;
    const cached = join(CACHE, path);
    let meta = {};
    try {
      meta = JSON.parse(await readFile(metaOf(cached), "utf8"));
    } catch {}
    if (Date.now() - (meta.checked ?? 0) < CHECK_MS) continue;
    try {
      const headers = {};
      if (meta.etag) headers["if-none-match"] = meta.etag;
      if (meta.lastModified) headers["if-modified-since"] = meta.lastModified;
      const res = await realFetch(SOURCE + path, { headers, signal: AbortSignal.timeout(15_000) });
      if (res.status === 304) {
        await writeFile(metaOf(cached), JSON.stringify({ ...meta, checked: Date.now() }));
      } else if (res.ok) {
        await keep(path, Buffer.from(await res.arrayBuffer()), res.headers);
        changed++;
      }
    } catch {}
  }
  if (changed) log(changed, "cached samples changed on the site; the next start plays them");
}
// Tone.Draw schedules each bar's state emit on requestAnimationFrame.
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
// BitCrusher's AudioWorklet wants a secure context and a `self`.
// The polyfill's `window` is its own object, and standardized-audio-context
// reads `window.isSecureContext`.
globalThis.isSecureContext = true;
globalThis.window.isSecureContext = true;
globalThis.self = globalThis;

const rejections = new Map();
process.on("unhandledRejection", (err) => {
  const msg = String(err?.message ?? err).slice(0, 120);
  rejections.set(msg, (rejections.get(msg) ?? 0) + 1);
  if (rejections.get(msg) === 1) log("unhandled rejection:", msg);
});

// --- The engine -------------------------------------------------------------
const Tone = await import("tone");
if (process.env.STATION_TRACE) {
  // Log every mono-synth note: when it's asked for vs. the audio clock.
  const orig = Tone.Synth.prototype.triggerAttackRelease;
  Tone.Synth.prototype.triggerAttackRelease = function (note, dur, time, vel) {
    const now = this.context.currentTime;
    const d = this.toSeconds(dur);
    console.error(
      `[trace] ${String(note).padEnd(4)} dur ${d.toFixed(2)} at ${(+time).toFixed(3)} now ${now.toFixed(3)} lead ${(+time - now).toFixed(3)}`,
    );
    return orig.call(this, note, dur, time, vel);
  };
}
// STATION_LATENCY=interactive|balanced|playback (PROTOTYPE, Jam): the output buffer.
const ctx = new AudioContext({
  latencyHint: process.env.STATION_LATENCY ?? "playback",
  ...(process.env.STATION_SILENT ? { sinkId: { type: "none" } } : {}),
});
Tone.setContext(ctx);
const { createTrackEngine, DEFAULT_VIBE, JAM_VOICES, JAM_LAYOUT, JAM_MIDI_LOW, JAM_MIDI_HIGH, STANDARDS, jamLights, keyToMidi, mergeVibe } =
  await import("./dist/engine.mjs");

// --- The Vibe: a named one, plus any changes made with words ---------------
// Remembered beside the sample cache, so the next run starts where this left off.
const VIBE_FILE = join(homedir(), "Library/Caches/cozytopia/station-vibe.json");
let label = { name: DEFAULT_NAME, words: [] };
let initial = NAMED_VIBES[DEFAULT_NAME];
try {
  const saved = JSON.parse(await readFile(VIBE_FILE, "utf8"));
  initial = checkPatch(saved.vibe, STANDARDS);
  label = { name: String(saved.label?.name ?? "custom"), words: (saved.label?.words ?? []).map(String) };
} catch {}
const engine = createTrackEngine(initial);
const saveVibe = () =>
  mkdir(dirname(VIBE_FILE), { recursive: true })
    .then(() => writeFile(VIBE_FILE, JSON.stringify({ label, vibe: settable(engine.getVibe()) }, null, 2)))
    .catch((e) => log("couldn't save the Vibe:", e.message));
/** Apply a Vibe change and answer what it changed. */
function applyVibe(next, newLabel) {
  const before = engine.getVibe();
  engine.setVibe(next);
  label = newLabel;
  saveVibe();
  return { changes: changes(before, engine.getVibe()), label };
}

const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
let lastKey = "";
engine.subscribe((s) => {
  const key = `${s.seed}:${s.songBar}:${s.paused}:${s.volume}:${s.stay}:${s.jamming}:${s.chordTones.join(",")}`;
  if (key === lastKey) return;
  lastKey = key;
  const state = {
    type: "state",
    playing: s.playing,
    paused: s.paused,
    title: s.title,
    standard: s.standard.title,
    key: s.keyName,
    bpm: s.bpm,
    section: s.sections[s.section]?.label ?? null,
    bar: s.songBar,
    bars: s.songBars,
    chord: s.chord,
    lineup: s.lineup,
    lead: s.leadVoice,
    phase: s.phase,
    upNext: s.upNext?.title ?? null,
    stay: s.stay,
    volume: s.volume,
    keyPc: s.keyPc,
    minor: s.minor,
    chordTones: s.chordTones,
    jamming: s.jamming,
    // How each note above the tonic lights, while a Jam is on.
    ...(s.jamming ? { lights: jamLights(s.keyPc, s.minor, s.chordTones) } : {}),
  };
  out(state);
  if (SOCKET) publish(state);
});

let meterPeak = 0;
if (process.env.STATION_METER) {
  const meter = new Tone.Meter({ normalRange: true, smoothing: 0 });
  Tone.getDestination().connect(meter);
  setInterval(() => (meterPeak = Math.max(meterPeak, meter.getValue())), 5);
}

// PROTOTYPE (Jam): how long a press took to reach us (the mod stamps it), and
// how much later than that it can sound (the output buffer).
const jamLag = { n: 0, sum: 0, max: 0, recent: [] };
function jamStats() {
  const r = [...jamLag.recent].sort((a, b) => a - b);
  return {
    notes: jamLag.n,
    arriveAvgMs: jamLag.n ? Math.round(jamLag.sum / jamLag.n) : null,
    arriveMedianMs: r.length ? r[Math.floor(r.length / 2)] : null,
    arriveMaxMs: jamLag.max,
    baseLatencyMs: Math.round((ctx.baseLatency ?? 0) * 1000),
    outputLatencyMs: Math.round((ctx.outputLatency ?? 0) * 1000),
    latencyHint: process.env.STATION_LATENCY ?? "playback",
  };
}

// Render load, where the context reports it.
const load = { avg: 0, peak: 0, underruns: 0, updates: 0 };
try {
  ctx.renderCapacity.addEventListener("update", (e) => {
    load.avg = e.averageLoad;
    load.peak = Math.max(load.peak, e.peakLoad);
    load.underruns += e.underrunRatio > 0 ? 1 : 0;
    load.updates++;
  });
  ctx.renderCapacity.start({ updateInterval: 1 });
} catch (e) {
  log("no renderCapacity:", e.message);
}

const t0 = performance.now();
// Where the audio clock started on the wall clock: set once the band plays.
let tAudio0 = null;
let cpu0 = process.cpuUsage();
let tCpu = performance.now();
function stats() {
  const now = performance.now();
  const cpu = process.cpuUsage(cpu0);
  const pct = ((cpu.user + cpu.system) / 1000 / (now - tCpu)) * 100;
  cpu0 = process.cpuUsage();
  tCpu = now;
  const m = process.memoryUsage();
  const o = {
    type: "stats",
    minutes: +((now - t0) / 60000).toFixed(1),
    cpu: +pct.toFixed(1),
    rssMB: Math.round(m.rss / 1e6),
    heapMB: Math.round(m.heapUsed / 1e6),
    externalMB: Math.round(m.external / 1e6),
    // Drift: how far the audio clock has wandered from the wall clock.
    driftMs: tAudio0 === null ? null : Math.round(ctx.currentTime * 1000 - (now - tAudio0)),
    load: { avg: +load.avg.toFixed(3), peak: +load.peak.toFixed(3), underrunSeconds: load.underruns },
    samples: fetched,
    rejections: Object.fromEntries(rejections),
  };
  load.peak = 0;
  out(o);
  return o;
}

const SOCKET = process.env.STATION_SOCKET;
// Beside the socket: why the last player died, for every session's row.
const CRASH = SOCKET ? join(dirname(SOCKET), "cozy-station.crash") : null;
// How long the player plays on after the last session checks in.
const IDLE_MS = Number(process.env.STATION_IDLE_MS ?? 10_000);
let quitting = false;
let socketIno = null;
let ready = false;
// The band's state as the rows draw it, numbered so a long poll can wait for
// a newer one.
let shared = { seq: 0, now: null };
const waiting = new Set();
const publish = (now) => {
  shared = { seq: shared.seq + 1, now };
  for (const w of waiting) w();
  waiting.clear();
};
// Who checked in last and when; who holds the Jam.
let lastCheckIn = Date.now();
const sessions = new Map();
let jamOwner = null;
// Only a request naming its session checks in: a look from outside
// (curl, a test) doesn't keep the band playing.
const checkIn = (req) => {
  const id = req.headers["x-cozy-session"];
  if (typeof id === "string" && id) {
    lastCheckIn = Date.now();
    if (!sessions.has(id)) log("session", id.slice(0, 8), "checked in");
    sessions.set(id, lastCheckIn);
  }
};
const stateReply = () => ({
  seq: shared.seq,
  version: VERSION,
  pid: process.pid,
  ready,
  now: shared.now,
  jamOwner,
  sessions: sessions.size,
});

// A fatal error: leave a note for the rows, and leave the socket in place so
// they can tell a crash (refused) from a stop (gone).
function fatal(err) {
  // Quitting mid-start (a stop while tuning in) can break the start: not a crash.
  if (quitting) process.exit(0);
  const msg = String(err?.stack ?? err?.message ?? err)
    .split("\n")[0]
    .slice(0, 200);
  log("fatal:", msg);
  if (CRASH)
    try {
      writeFileSync(CRASH, msg);
    } catch {}
  process.exit(1);
}
process.on("uncaughtException", fatal);

// Open the socket before the band starts, so a command sent while it's
// tuning in still lands.
if (SOCKET) {
  const { createServer } = await import("node:http");
  const { connect } = await import("node:net");
  const server = createServer((req, res) => {
    checkIn(req);
    const url = new URL(req.url ?? "/", "http://station");
    if (req.method === "GET" && url.pathname === "/state") {
      // Answer at once if the caller hasn't seen this state, else when it changes
      // (or after `wait` ms, which keeps the check-ins coming).
      const since = Number(url.searchParams.get("since") ?? -1);
      const wait = Math.min(5000, Math.max(0, Number(url.searchParams.get("wait") ?? 0)));
      const answer = () => {
        if (res.writableEnded) return;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(stateReply()));
      };
      if (since !== shared.seq || !wait) return answer();
      waiting.add(answer);
      const t = setTimeout(() => (waiting.delete(answer), answer()), wait);
      res.on("close", () => (clearTimeout(t), waiting.delete(answer)));
      return;
    }
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      let error = null;
      let reply = null;
      try {
        const c = parse(body);
        if (c) reply = run(c, req.headers["x-cozy-session"]);
      } catch (e) {
        error = e.message;
      }
      const s = engine.getState();
      res.writeHead(error ? 400 : 200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          ok: !error,
          error,
          paused: s.paused,
          volume: s.volume,
          stay: s.stay,
          title: s.title,
          vibe: engine.getVibe(),
          label,
          version: VERSION,
          seq: shared.seq,
          pid: process.pid,
          ...(reply && typeof reply === "object" && !(reply instanceof Promise) ? reply : {}),
        }),
      );
    });
  });
  // Claim the socket. Taken by a live player: that one is the Station, so
  // go. Taken by a dead one (it refuses): clear it and claim again.
  const listen = () =>
    new Promise((ok, fail) => {
      server.once("error", fail);
      server.listen(SOCKET, () => (server.off("error", fail), ok()));
    });
  const alive = () =>
    new Promise((ok) => {
      const c = connect(SOCKET);
      c.once("connect", () => (c.destroy(), ok(true)));
      c.once("error", () => ok(false));
    });
  try {
    await listen();
  } catch (e) {
    if (e.code !== "EADDRINUSE") fatal(e);
    if (await alive()) {
      log("another player already holds", SOCKET);
      process.exit(0);
    }
    await unlink(SOCKET).catch(() => {});
    try {
      await listen();
    } catch (e) {
      // Another player cleared the dead socket and claimed it first: it's
      // the Station. Not a crash, so no note.
      if (e.code === "EADDRINUSE" && (await alive())) {
        log("another player claimed", SOCKET, "first");
        process.exit(0);
      }
      fatal(e);
    }
  }
  server.on("error", (e) => log("socket error:", e.message));
  socketIno = statSync(SOCKET).ino;
  if (CRASH) await unlink(CRASH).catch(() => {});
  log("listening on", SOCKET, "version", VERSION);
  // The machine's one Station clears the earlier players' sample cache, whose
  // files may predate the site's fixes.
  await rm(OLD_CACHE, { recursive: true, force: true }).catch(() => {});
  let lastTick = Date.now();
  setInterval(() => {
    // Back from sleep (the ticks stopped): give the sessions a fresh window
    // to check in, rather than quitting on the first tick or forgetting them
    // (a `bye` meanwhile must still see the others).
    const t = Date.now();
    if (t - lastTick > 3000) {
      lastCheckIn = t;
      for (const id of sessions.keys()) sessions.set(id, t);
    }
    lastTick = t;
    for (const [id, at] of sessions) if (t - at > IDLE_MS) sessions.delete(id);
    // Two players that claimed a dead socket at once: the one whose socket
    // was replaced goes, leaving the socket to the other.
    let ino = null;
    try {
      ino = statSync(SOCKET).ino;
    } catch {}
    if (ino !== socketIno) {
      log("the socket isn't ours any more");
      socketIno = null;
      return quit();
    }
    if (Date.now() - lastCheckIn > IDLE_MS) {
      log(`no session has checked in for ${IDLE_MS / 1000} s`);
      quit();
    }
  }, 1000).unref?.();
}
process.on("SIGINT", () => (log("SIGINT"), quit()));
process.on("SIGTERM", () => (log("SIGTERM"), quit()));
process.on("exit", (code) => LOG && appendFileSync(LOG, `${new Date().toISOString()} pid ${process.pid} exit ${code}\n`));

out({ type: "loading" });
const tStart = performance.now();
await engine.start().catch(fatal);
ready = true;
tAudio0 = performance.now() - ctx.currentTime * 1000;
log(`playing in ${Math.round(performance.now() - tStart)} ms from ${isUrl ? SOURCE + " (cache " + CACHE + ")" : resolve(SOURCE)}`);
log(engine.describe());
out({ type: "ready", ms: Math.round(performance.now() - tStart), samples: fetched });
if (isUrl) void checkCached();
setInterval(stats, 60_000).unref?.();

// --- Commands on stdin ----------------------------------------------------
function parse(line) {
  line = line.trim();
  if (!line) return null;
  if (line.startsWith("{")) return JSON.parse(line);
  const [cmd, value] = line.split(/\s+/);
  return { cmd, value: value === undefined ? undefined : Number(value) };
}

function run(c, session) {
  const paused = engine.getState().paused;
  switch (c.cmd) {
    case "toggle":
      return paused ? engine.resume() : engine.pause();
    case "play":
      return engine.resume();
    case "pause":
      return engine.pause();
    case "next":
      return engine.next();
    case "stay":
      return engine.setVibe({ stay: c.value === undefined ? !engine.getVibe().stay : !!c.value });
    case "vol":
      return engine.setVolume(Math.max(0, Math.min(100, c.value)) / 100);
    case "vibe": {
      const patch = checkPatch(c.patch ?? {}, STANDARDS);
      const words = typeof c.words === "string" && c.words.trim() ? c.words.trim() : "by hand";
      return applyVibe(patch, { name: label.name, words: [...label.words, words].slice(-5) });
    }
    case "vibe-name": {
      const named = NAMED_VIBES[c.name];
      if (!named) throw new Error(`no Vibe is named ${c.name}; the names are ${Object.keys(NAMED_VIBES).join(", ")}`);
      const now = engine.getVibe();
      return applyVibe({ ...mergeVibe(DEFAULT_VIBE, named), stay: now.stay, motif: now.motif }, { name: c.name, words: [] });
    }
    case "vibe-get":
      return;
    case "vibe-info":
      return {
        settings: SETTINGS,
        names: Object.keys(NAMED_VIBES),
        standards: STANDARDS.map((t) => ({ id: t.id, title: t.title, mood: t.mood, feel: t.feel })),
        current: settable(engine.getVibe()),
      };
    case "jam":
      // One Jam at a time: the newest takes the seat, and turning it off
      // counts only from the session holding it.
      if (!c.on && session && jamOwner && session !== jamOwner) return { jamming: true };
      jamOwner = c.on ? (session ?? null) : null;
      // A new state number, so every long poll hears who holds the Jam now
      // and a reply from before this can be told apart.
      publish(shared.now);
      engine.jam(!!c.on);
      if (c.patch) engine.jamSet(c.patch);
      if (c.on) Object.assign(jamLag, { n: 0, sum: 0, max: 0, recent: [] });
      else log("jam over:", JSON.stringify(jamStats()));
      return { jam: engine.jamSet({}), jamming: !!c.on, voices: JAM_VOICES, layout: JAM_LAYOUT };
    case "jam-set":
      return { jam: engine.jamSet(c.patch ?? {}) };
    case "notes": {
      // A key, its Shift and the octave (packages/music/src/jam-keys.ts); or,
      // from a session older than this player, MIDI notes.
      const midi =
        typeof c.key === "string"
          ? [keyToMidi(c.key, !!c.shift, engine.getState().keyPc, Number.isFinite(c.octave) ? c.octave : 0)].filter((m) => m !== null)
          : (Array.isArray(c.midi) ? c.midi : []).filter((m) => Number.isFinite(m) && m >= JAM_MIDI_LOW && m <= JAM_MIDI_HIGH);
      engine.jamPlay(midi);
      if (Number.isFinite(c.sent)) {
        const lag = Date.now() - c.sent;
        jamLag.n++;
        jamLag.sum += lag;
        jamLag.max = Math.max(jamLag.max, lag);
        jamLag.recent = [...jamLag.recent, lag].slice(-50);
      }
      return { lagMs: Number.isFinite(c.sent) ? Date.now() - c.sent : null };
    }
    case "jam-stats":
      return { jamStats: jamStats(), jamReady: engine.jamReady() };
    case "meter": {
      // PROTOTYPE (Jam): the output's peak since the last ask (STATION_METER=1).
      const p = meterPeak;
      meterPeak = 0;
      return { peak: +p.toFixed(4) };
    }
    case "bye":
      // A session leaving Claude Code: the last one to go stops the band now,
      // rather than when the check-ins run out.
      if (session) sessions.delete(session);
      log("session", String(session ?? "?").slice(0, 8), "left,", sessions.size, "still here");
      // After the reply goes out, and only if no session checked in meanwhile.
      if (SOCKET && sessions.size === 0) setTimeout(() => sessions.size === 0 && quit(), 50);
      return { sessions: sessions.size };
    case "stats":
      return stats();
    case "describe":
      return log(engine.describe());
    case "quit":
      return quit();
    default:
      log("unknown command:", c.cmd);
  }
}

async function quit() {
  if (quitting) return;
  quitting = true;
  // Whatever goes wrong below, go.
  setTimeout(() => process.exit(0), 1500).unref?.();
  try {
    stats();
  } catch (e) {
    log("no stats at quit:", e.message);
  }
  log("quitting");
  // Only remove the socket if it's still ours: a player started after us
  // (a reload of the mod) may already be listening at the same path.
  if (SOCKET && socketIno !== null) {
    try {
      if (statSync(SOCKET).ino === socketIno) await unlink(SOCKET);
    } catch {}
  }
  try {
    engine.dispose();
  } catch (e) {
    log("dispose:", e.message);
  }
  await ctx.close().catch(() => {});
  process.exit(0);
}

createInterface({ input: process.stdin }).on("line", (line) => {
  try {
    const c = parse(line);
    if (c) run(c);
  } catch (e) {
    log("bad command:", e.message);
  }
});
process.stdin.on("end", () => {
  if (!process.stdin.isTTY && !SOCKET && process.env.STATION_KEEP_ALIVE !== "1") quit();
});
