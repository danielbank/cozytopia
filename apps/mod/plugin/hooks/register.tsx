// The Station in Claude Code: `/cozy` plays the Track through the
// speakers while Claude works, and a "now playing" row sits above the prompt.
//
//   claude --plugin-dir apps/mod/plugin     (from the repo: the player's source)
//
// Installed from the marketplace, it runs the bundle apps/mod/release.mjs puts
// in apps/mod/plugin/player instead, with samples from the site.
//
// One Station per machine, shared by every session. The music runs in one
// detached Node process (started by apps/mod/player/launch.mjs) on a fixed Unix
// socket, not tied to the session that started it. Every session long-polls
// its state for the row (which also checks in: the player quits ~10 s after
// the last session stops) and steers it with HTTP POSTs. A reload of this
// module leaves the band playing.

import { atom, read, update } from "claude-code";
import type { EngineInterface, Register } from "claude-code";

import type { CozyJamKeep, CozyJamPlay, CozyNow, CozyStatus } from "../types";
import { VIBE_NAMES } from "./vibe-names.mjs";

const now = atom({ plugin: "cozytopia", key: "now" } as const, null);
const status = atom({ plugin: "cozytopia", key: "status" } as const, { kind: "off" });
const jamKeep = atom({ plugin: "cozytopia", key: "jamKeep" } as const, { voice: "rhodes", level: 0.75 } as CozyJamKeep);
const jamPlay = atom({ plugin: "cozytopia", key: "jamPlay" } as const, null as CozyJamPlay | null);
// This process's own mark, kept across reloads: two terminals resumed on the
// same session are two sessions to the player.
const instance = atom({ plugin: "cozytopia", key: "instance" } as const, "");
const JAM_PANE = "jam";

type $ = EngineInterface;

const SUBCOMMANDS: [string, string][] = [
  ["next", "skip to the next Song"],
  ["pause", "pause or resume"],
  ["vol", "volume, 0–100"],
  ["stay", "keep playing this Song (toggle)"],
  ["vibe", "a named Vibe (rainy, late-night, …) or your own words"],
  ["status", "what is playing now"],
  ["stats", "CPU, memory and drift of the player"],
  ["jam", "play along from the keyboard"],
  ["stop", "stop the music"],
];

const USAGE = "/cozy starts or stops the Station. " + SUBCOMMANDS.map(([name, what]) => `/cozy ${name}: ${what}`).join(" · ");

// Where the machine's one player listens, and this session's name to it.
let socket = "";
let crashNote = "";
let sessionId = "";
let myVersion = "0.0.0";
// While a start is under way, the row says "tuning in" even before the
// player's socket is up.
let launchedAt = 0;
const LAUNCH_GRACE_MS = 20_000;
// The player's state number the poll last heard.
let seenSeq = -1;
let replacing = false;
// Bumped by every stop: a start still awaiting the build or the launcher
// sees it changed and stops what it started.
let gen = 0;
// Whether this session has started or followed a player. Until then, no
// crash note shows here: it's about a Station this session never heard.
let followed = false;
// Whether the error row is a crash read from the note (cleared when the note
// goes), rather than a start that failed here (kept until the next /cozy).
let crashShown = false;

type Paths = { dev: true; cwd: string; launcher: string; build: string; engine: string } | { dev: false; cwd: string; launcher: string };

async function paths($: $): Promise<Paths | null> {
  // From a checkout of the repo with its node_modules: the player's source,
  // so a change to it plays at the next start. Only the repo holding the mod,
  // never the session's working directory: that could be any repo, and its
  // apps/mod/player would run as node.
  const mod = `${$.plugin.root}/..`;
  const repo = `${mod}/../..`;
  if ((await $.fs.exists(`${mod}/player/player.mjs`)) && (await $.fs.exists(`${mod}/node_modules/node-web-audio-api/package.json`))) {
    return {
      dev: true,
      cwd: repo,
      launcher: `${mod}/player/launch.mjs`,
      build: `${mod}/player/build.mjs`,
      engine: `${mod}/player/dist/engine.mjs`,
    };
  }
  // Installed: the bundle apps/mod/release.mjs put inside the mod.
  const own = `${$.plugin.root}/player`;
  if (await $.fs.exists(`${own}/launch.mjs`)) return { dev: false, cwd: own, launcher: `${own}/launch.mjs` };
  return null;
}

const NODE_MAJOR = 22;

/** Why Node on PATH can't run the player, or null when it can. */
async function nodeProblem($: $): Promise<string | null> {
  const r = await $.process.run(["node", "--version"], { timeoutMs: 5_000 }).catch(() => null);
  const version = r?.exitCode === 0 ? r.stdout.trim() : "";
  if (!version)
    return `the Station needs Node ${NODE_MAJOR} or newer on your PATH, and there's no node there. Get it from https://nodejs.org`;
  const major = Number(version.replace(/^v/, "").split(".")[0]);
  if (!(major >= NODE_MAJOR))
    return `the Station needs Node ${NODE_MAJOR} or newer, and your node is ${version}. Get a newer one from https://nodejs.org`;
  return null;
}

async function setup($: $) {
  // Always a folder of the person's own (macOS sets TMPDIR per user), never the
  // shared /tmp/: one Station per person, steered by whatever runs as them.
  const tmp = ((await $.env.get("TMPDIR")) ?? `${await $.env.get("HOME")}/Library/Caches/cozytopia/`).replace(/\/?$/, "/");
  socket = `${tmp}cozy-station.sock`;
  crashNote = `${tmp}cozy-station.crash`;
  let mark = await read($, instance);
  if (!mark) {
    mark = Math.random().toString(36).slice(2, 10);
    await update($, instance, () => mark);
  }
  sessionId = `${await $.session.id()}.${mark}`;
  try {
    myVersion = String(JSON.parse(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`)).version ?? myVersion);
  } catch {}
}

/** Whether version a is older than b (x.y.z, numbers compared). */
function older(a: string, b: string): boolean {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x !== y) return x < y;
  }
  return false;
}

const isOn = async ($: $) => {
  const s = await read($, status);
  return s.kind === "on" || s.kind === "starting";
};

async function start($: $): Promise<string> {
  const s = await read($, status);
  if (s.kind === "on") return "The Station is already playing.";
  if (s.kind === "starting") return "The Station is tuning in…";
  return launch($);
}

async function launch($: $): Promise<string> {
  const p = await paths($);
  if (!p) {
    const message = `can't find the player inside the mod at ${$.plugin.root}`;
    await update($, status, (): CozyStatus => ({ kind: "error", message }));
    return `Station: ${message}`;
  }
  // Take this start's number and say so before the Node check, which can be
  // slow behind a version manager: a stop or a second /cozy meanwhile sees it.
  const myGen = ++gen;
  launchedAt = Date.now();
  followed = true;
  crashShown = false;
  await update($, status, (): CozyStatus => ({ kind: "starting", since: launchedAt }));
  const noNode = await nodeProblem($);
  if (gen !== myGen) return "Station off.";
  if (noNode) {
    launchedAt = 0;
    await update($, status, (): CozyStatus => ({ kind: "error", message: noNode }));
    return `Station: ${noNode}`;
  }
  if (p.dev && !(await $.fs.exists(p.engine))) {
    const built = await $.process.run(["node", p.build], { cwd: p.cwd, timeoutMs: 120_000 });
    if (built.exitCode !== 0) {
      launchedAt = 0;
      const message = `couldn't build the engine: ${built.stderr.trim().split("\n").pop()}`;
      await update($, status, (): CozyStatus => ({ kind: "error", message }));
      return `Station: ${message}`;
    }
  }
  if (gen !== myGen) return "Station off.";
  // From the repo, its own public/ samples; installed, the site's, cached.
  const local =
    p.dev && (await $.fs.exists(`${p.cwd}/apps/web/public/instruments/piano/A2.m4a`))
      ? { COZY_SAMPLES: `${p.cwd}/apps/web/public` }
      : ({} as Record<string, string>);
  const tmp = socket.slice(0, socket.lastIndexOf("/") + 1);
  // The launcher detaches the player into its own process and returns once
  // it's listening, or says why it died first. If another session's player
  // got the socket first, this one quits and that one plays.
  const ran = await $.process
    .run(["node", p.launcher], {
      cwd: p.cwd,
      env: { STATION_SOCKET: socket, STATION_VERSION: myVersion, STATION_LOG: `${tmp}cozy-station.log`, ...local },
      timeoutMs: 15_000,
    })
    .catch((err: unknown) => ({ exitCode: 1, stderr: String((err as Error)?.message ?? err) }));
  if (ran.exitCode !== 0) {
    launchedAt = 0;
    if (gen !== myGen) return "Station off.";
    const message = `couldn't start the player: ${ran.stderr.trim().split("\n").pop()}`;
    await update($, status, (): CozyStatus => ({ kind: "error", message }));
    return `Station: ${message}`;
  }
  // A stop came while the launcher waited, and found nothing listening yet:
  // the player is listening now, so stop it.
  if (gen !== myGen) {
    await send($, "quit");
    return "Station off.";
  }
  pollAgainAt = 0;
  void poll($);
  return "♪ Station on. Tuning in…";
}

// --- Every session follows the one player -----------------------------------

let polling = false;
let pollAgainAt = 0;

/** One long poll: the player's state when it changes, or every few seconds. */
async function poll($: $) {
  if (polling || !socket) return;
  polling = true;
  try {
    const since = seenSeq;
    const res = await $.http.fetch(`http://station/state?since=${since}&wait=3000`, {
      socketPath: socket,
      headers: { "x-cozy-session": sessionId },
    });
    await onState($, JSON.parse(res.text));
  } catch {
    await onSilence($);
  } finally {
    polling = false;
  }
}

async function onState(
  $: $,
  r: { seq: number; version: string; pid: number; ready: boolean; now: Record<string, any> | null; jamOwner: string | null },
) {
  seenSeq = r.seq;
  launchedAt = 0;
  followed = true;
  crashShown = false;
  // A player from an older plugin: replace it rather than steer it.
  if (older(r.version, myVersion) && !replacing) {
    replacing = true;
    void replace($).finally(() => (replacing = false));
    return;
  }
  if (!r.ready || !r.now) {
    const s = await read($, status);
    if (s.kind !== "starting") await update($, status, (): CozyStatus => ({ kind: "starting", since: Date.now() }));
    return;
  }
  const msg = r.now;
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
  };
  await update($, now, () => next);
  const s = await read($, status);
  if (s.kind !== "on")
    await update($, status, (): CozyStatus => ({ kind: "on", readyMs: s.kind === "starting" ? Date.now() - s.since : null }));
  // One Jam at a time: another session took the seat, or a new player
  // (a restart) has no Jam. A state from before this Jam began (an older
  // number from the same player) says nothing about it.
  if (!jamOpen || !jamAt) return;
  const restarted = r.pid !== jamAt.pid;
  if (restarted || (r.seq >= jamAt.seq && r.jamOwner !== sessionId)) {
    jamMoved = true;
    jamOpen = false;
    await update($, jamPlay, () => null);
    await $.ui.close({ id: JAM_PANE });
    $.ui.toast(restarted ? "The Station restarted, so the Jam is over." : "The Jam moved to another session.");
  }
}

/** No answer on the socket: off (no socket), crashed (a socket that refuses), or still starting. */
async function onSilence($: $) {
  seenSeq = -1;
  // Wait a little longer before asking again when nothing is there, and
  // longer still in a session that hasn't used the Station.
  pollAgainAt = Date.now() + (followed ? 1500 : 5000);
  if (launchedAt && Date.now() - launchedAt < LAUNCH_GRACE_MS) return;
  launchedAt = 0;
  if (!followed) return;
  const [hasSocket, hasNote] = await Promise.all([$.fs.exists(socket), $.fs.exists(crashNote)]);
  if (!hasSocket && !hasNote) {
    const s = await read($, status);
    // A start that failed here keeps its row until the next /cozy.
    if (s.kind === "error" && !crashShown) return;
    crashShown = false;
    if (s.kind !== "off") {
      await update($, status, (): CozyStatus => ({ kind: "off" }));
      await update($, now, () => null);
    }
    return;
  }
  const note = hasNote ? (await $.fs.read(crashNote).catch(() => "")).trim() : "";
  const message = `the player stopped${note ? `: ${note}` : ""}`;
  const s = await read($, status);
  if (s.kind === "error" && s.message === message) return;
  crashShown = true;
  await update($, now, () => null);
  await update($, status, (): CozyStatus => ({ kind: "error", message }));
}

/** Swap an older plugin's player for this one's: a short gap and a new Song. */
async function replace($: $) {
  await send($, "quit");
  for (let i = 0; i < 30 && (await $.fs.exists(socket)); i++) await $.clock.sleep(100);
  await launch($);
}

async function send($: $, line: string): Promise<Record<string, any> | null> {
  if (!socket) return null;
  try {
    const res = await $.http.fetch("http://station/", {
      method: "POST",
      body: line,
      socketPath: socket,
      headers: { "x-cozy-session": sessionId },
    });
    return JSON.parse(res.text);
  } catch {
    return null;
  }
}

async function stop($: $): Promise<string> {
  const s = await read($, status);
  gen++;
  launchedAt = 0;
  crashShown = false;
  await update($, status, (): CozyStatus => ({ kind: "off" }));
  await update($, now, () => null);
  const r = await send($, "quit");
  // A crashed player left its socket and a note: clear both, so every row goes quiet.
  if (!r) await $.process.run(["rm", "-f", socket, crashNote]).catch(() => {});
  return s.kind === "off" ? "The Station is off." : "Station off.";
}

async function run($: $, args: string): Promise<string> {
  const [sub = "", ...rest] = args.trim().split(/\s+/);
  const arg = rest.join(" ");
  const on = await isOn($);
  if (sub === "") return on ? stop($) : start($);
  if (sub === "start" || (sub === "play" && !on)) return start($);
  if (sub === "stop") return stop($);
  if (sub === "help") return USAGE;
  if (!SUBCOMMANDS.some(([name]) => name === sub) && sub !== "play") return `Unknown: /cozy ${sub}. ${USAGE}`;
  if (sub === "jam") return jam($);
  if (!on) return "The Station is off. /cozy starts it.";

  if (sub === "status") {
    const n = await read($, now);
    return n ? `♪ ${n.paused ? "❚❚" : "▶"} ${nowParts(n).join(" · ")}` : "Tuning in…";
  }
  if (sub === "stats") {
    const t = (await send($, "stats")) as any;
    if (!t) return "No stats yet.";
    if (!t.ok) return `Station: ${t.error}`;
    if (t.type !== "stats") return "No stats yet.";
    const src = t.samples ?? {};
    const drift = t.driftMs === null ? "no drift yet (tuning in)" : `drift ${t.driftMs} ms`;
    return (
      `Station: ${t.minutes} min · CPU ${t.cpu}% of a core · ${t.rssMB} MB · ${drift} · ` +
      `render load ${t.load?.avg} (peak ${t.load?.peak}) · ${t.load?.underrunSeconds} underrun s · ` +
      `samples ${src.network ?? 0} downloaded, ${src.cache ?? 0} cached, ${src.disk ?? 0} local`
    );
  }
  let line = sub;
  if (sub === "pause") line = "toggle";
  if (sub === "vol") {
    const n = Number(arg);
    if (!arg || !Number.isFinite(n)) {
      const s = await read($, now);
      return `Volume ${Math.round((s?.volume ?? 0) * 100)}. /cozy vol <0–100> sets it.`;
    }
    line = `vol ${Math.max(0, Math.min(100, n))}`;
  }
  if (sub === "vibe") return vibe($, arg);
  const r = await send($, line);
  if (!r) return "The Station is still tuning in. Try again in a moment.";
  if (!r.ok) return `Station: ${r.error}`;
  switch (sub) {
    case "next":
      return "⏭ Next Song.";
    case "pause":
      return r.paused ? "❚❚ Paused." : "▶ Playing.";
    case "play":
      return "▶ Playing.";
    case "vol":
      return `Volume ${Math.round(r.volume * 100)}.`;
    case "stay":
      return r.stay ? "Staying on this Song." : "Moving on after this Song.";
  }
  return "OK.";
}

// --- /cozy jam (PROTOTYPE) --------------------------------------------------

// The highest event number played from the keyboard surface: a post carries
// the last few, and only newer ones are played.
let jamSeen = 0;
let jamTiming: { sent: number; lags: number[] } = { sent: 0, lags: [] };

async function jam($: $): Promise<string> {
  if (!(await isOn($))) {
    await start($);
    // Wait for the band (the first start downloads samples).
    for (let i = 0; i < 60; i++) {
      if ((await read($, status)).kind !== "starting") break;
      await $.clock.sleep(500);
    }
  }
  const s = await read($, status);
  if (s.kind !== "on")
    return s.kind === "error" ? `Station: ${s.message}` : "The Station is still tuning in. Try /cozy jam again in a moment.";
  const keep = await read($, jamKeep);
  jamMoved = false;
  jamSeen = 0;
  jamTiming = { sent: 0, lags: [] };
  jamLast = { key: "", at: 0 };
  await update($, jamPlay, (): CozyJamPlay => ({ octave: 0, pedal: false, wobble: false, voice: keep.voice, level: keep.level, lit: "" }));
  const r = await send(
    $,
    JSON.stringify({ cmd: "jam", on: true, patch: { voice: keep.voice, level: keep.level, pedal: false, wobble: false } }),
  );
  if (!r?.ok) {
    await update($, jamPlay, () => null);
    return `Station: ${r?.error ?? "no answer from the player"}`;
  }
  jamAt = { pid: r.pid, seq: r.seq };
  if (Array.isArray(r.voices) && r.voices.length) jamVoices = r.voices.map(String);
  const opened = await $.ui.open({ id: JAM_PANE, title: "Jam", focus: true, closeOnEscape: true, rows: 12 });
  if (!opened.isPlaced) {
    // No pane, so no ui.close to end the Jam: end it here.
    await jamEnd($);
    return `Couldn't open the Jam: ${opened.reason}`;
  }
  jamOpen = true;
  return "♪ Jam on: type at the prompt to play (a is the tonic). The Lead lays out and the band stays on this Song. Escape leaves.";
}

async function jamEnd($: $) {
  jamOpen = false;
  // Another session took the Jam: it's theirs to end.
  if (jamMoved) return;
  // After any keys still in line, so none lands once the Jam is over.
  const st = await inJamLine(async () => {
    await update($, jamPlay, () => null);
    // Turning the Jam off leaves its tally alone (only turning it on resets it),
    // so the two asks can go out together.
    const [, st] = await Promise.all([send($, JSON.stringify({ cmd: "jam", on: false })), send($, "jam-stats")]);
    return st;
  });
  const t = st?.jamStats;
  if (t?.notes)
    $.ui.toast(`Jam over: ${t.notes} notes, a press reached the player in ${t.arriveMedianMs} ms (median), ${t.arriveMaxMs} ms at worst.`);
}

// The surface forwards the keys it gets after a click, numbered: a post
// carries the last few, and only newer ones are played.
async function onJamPost($: $, data: unknown) {
  const keys = (data as { keys?: unknown })?.keys;
  if (!Array.isArray(keys)) return;
  for (const k of keys as Record<string, any>[]) {
    if (typeof k?.seq !== "number" || k.seq <= jamSeen || typeof k.key !== "string") continue;
    jamSeen = k.seq;
    await jamKey($, k.key, !!k.shift);
  }
}

// Semitones above the tonic, as on a piano: white keys on the home row,
// black keys on the row above, each between the white key to its left
// (an index into JAM_WHITE) and the next. `a` is the Song's tonic. The
// keyboard picture gets these as props, so it draws the keys that sound.
const JAM_WHITE: [string, number][] = [
  ["a", 0],
  ["s", 2],
  ["d", 4],
  ["f", 5],
  ["g", 7],
  ["h", 9],
  ["j", 11],
  ["k", 12],
  ["l", 14],
  [";", 16],
  ["'", 17],
];
const JAM_BLACK: [string, number, number][] = [
  ["q", -1, -1],
  ["w", 1, 0],
  ["e", 3, 1],
  ["t", 6, 3],
  ["y", 8, 4],
  ["u", 10, 5],
  ["o", 13, 7],
  ["p", 15, 8],
];
const JAM_OFFSET = new Map<string, number>([...JAM_WHITE, ...JAM_BLACK.map(([k, semis]) => [k, semis] as [string, number])]);
const JAM_SHIFTED: Record<string, string> = { ":": ";", '"': "'" };
// The player names its voices when the Jam starts (packages/music/src/jam.ts).
let jamVoices = ["rhodes", "piano", "vibes", "harp"];
// The player drops notes outside the piano's range (apps/mod/player/player.mjs).
const MIDI_LOW = 24;
const MIDI_HIGH = 108;
let jamOpen = false;
let jamMoved = false;
// The player and state number the Jam began at: later states are about it.
let jamAt: { pid: number; seq: number } | null = null;
let jamLast = { key: "", at: 0 };

// Keys are played one at a time, in the order they came, each send awaited:
// a press reads and writes the latched state whole, and the player gets the
// pedal before the note after it.
let jamLine: Promise<unknown> = Promise.resolve();
function inJamLine<T>(job: () => Promise<T>): Promise<T> {
  const done = jamLine.then(job);
  jamLine = done.catch(() => {});
  return done;
}

// One key of the Jam, from the prompt or the clicked surface. A terminal
// sends presses only, never releases, so every effect is latched: n/m step
// the octave, space the pedal, x the wobble, z the sound, , and . the volume.
// Shift+note plays that note an octave up. False: not a Jam key.
function jamKey($: $, raw: string, shiftHeld: boolean): Promise<boolean> {
  const t = Date.now();
  return inJamLine(() => playJamKey($, raw, shiftHeld, t));
}

async function playJamKey($: $, raw: string, shiftHeld: boolean, t: number): Promise<boolean> {
  const [s, n] = await Promise.all([read($, jamPlay), read($, now)]);
  if (!s || !n) return false;
  const key = raw === "space" ? " " : raw;
  const lower = JAM_SHIFTED[key] ?? key.toLowerCase();
  const shifted = shiftHeld || key !== lower;
  const set = (patch: Partial<CozyJamPlay>) => update($, jamPlay, (p) => (p ? { ...p, ...patch } : p));

  const semis = JAM_OFFSET.get(lower);
  if (semis !== undefined) {
    // A held key repeats every ~30 ms: one press, not a machine gun.
    const repeat = lower === jamLast.key && t - jamLast.at < 60;
    jamLast = { key: lower, at: t };
    if (repeat) return true;
    const base = 60 - ((12 - n.keyPc) % 12);
    let midi = base + semis + 12 * s.octave + (shifted ? 12 : 0);
    // Past the piano's ends, the same note an octave in: what lights sounds.
    while (midi > MIDI_HIGH) midi -= 12;
    while (midi < MIDI_LOW) midi += 12;
    await send($, JSON.stringify({ cmd: "notes", midi: [midi], sent: t }));
    await set({ lit: lower });
    return true;
  }
  const jamSet = async (patch: Partial<CozyJamPlay>) => {
    await send($, JSON.stringify({ cmd: "jam-set", patch }));
    await set(patch);
    if (patch.voice !== undefined || patch.level !== undefined) {
      await update($, jamKeep, (k) => ({ voice: patch.voice ?? k.voice, level: patch.level ?? k.level }));
    }
  };
  switch (lower) {
    case "n":
      await set({ octave: Math.max(-2, s.octave - 1) });
      return true;
    case "m":
      await set({ octave: Math.min(2, s.octave + 1) });
      return true;
    case " ":
      await jamSet({ pedal: !s.pedal });
      return true;
    case "x":
      await jamSet({ wobble: !s.wobble });
      return true;
    case "z":
      await jamSet({ voice: jamVoices[(jamVoices.indexOf(s.voice) + 1) % jamVoices.length]! });
      return true;
    case ",":
    case ".": {
      const level = Math.round(Math.max(0, Math.min(1, s.level + (lower === "." ? 0.1 : -0.1))) * 10) / 10;
      await jamSet({ level });
      return true;
    }
  }
  return false;
}

// --- /cozy vibe ------------------------------------------------------------

const vibeLabel = (label: { name: string; words: string[] } | undefined) => (label ? [label.name, ...label.words].join(" + ") : "unknown");

const fmt = (v: unknown) => (typeof v === "number" ? String(+v.toFixed(2)) : v === null ? "none" : String(v));

/** One line naming what changed, in the glossary's words. */
function describeChanges(changes: { key: string; from: unknown; to: unknown }[], titles: Record<string, string>): string {
  const NAMES: Record<string, string> = {
    standard: "Standard",
    bpm: "tempo",
    colour: "Colour",
    density: "Busy-ness",
    focus: "Focus",
    warmth: "warmth",
    keysTone: "keys",
    leadVoice: "Lead",
    bassSound: "bass",
    laidBack: "laid-back",
    leadTalk: "Lead talk",
    leadRoam: "Lead roam",
    room: "room",
    kit: "kit",
  };
  return changes
    .map(({ key, from, to }) => {
      const [k, part] = key.split(".");
      if (k === "parts") return `${part} ${to ? "in" : "out"}`;
      const name = part ? `${part}${k === "mix" ? " level" : ""}` : (NAMES[k ?? ""] ?? k);
      if (k === "standard") return `Standard → ${titles[String(to)] ?? to} (next)`;
      return `${name} ${fmt(from)} → ${fmt(to)}`;
    })
    .join(", ");
}

const VIBE_SYSTEM = `You steer a Station: a small lo-fi jazz band (keys, bass, drums and a Lead) playing jazz Standards, with ambience beds, while someone works.
The listener says in their own words how they want the music to change. Turn that into changes to the band's settings.

Answer with one JSON object and nothing else:
{"summary": "<2-5 lower-case words naming the change>", "patch": {<only the settings that change>}}

- Change what the words ask for, plus whatever goes with it musically; leave everything else as it is.
- Make the musical leap: "more tritone substitutions" or "jazzier chords" raise colour; "simpler chords" lowers it; "calmer" or "less going on" raises focus and lowers intensity; "more energy" does the opposite; "darker" lowers warmth; "no drums" sets parts.drums false; "add a fire" raises beds.fireplace.
- Be decisive: a request for "more" of something moves its setting clearly (about a third of its range or more), not a token amount.
- Keep numbers inside each setting's range. Name a Standard by its id. For parts, mix and beds give an object with only the keys that change.
- If the words aren't about the music, answer {"summary": "", "patch": {}, "note": "<one short sentence>"}.`;

function vibePrompt(info: Record<string, any>, words: string): string {
  const range = (spec: any): string =>
    spec.kind === "number"
      ? `${spec.min}–${spec.max}${spec.int ? ", whole" : ""}`
      : spec.kind === "enum"
        ? spec.values.join(" | ")
        : spec.kind === "boolean"
          ? "true | false"
          : spec.kind === "key"
            ? "0–11 or null"
            : spec.kind === "standard"
              ? "a Standard id from the list below"
              : "";
  const lines = Object.entries(info.settings as Record<string, any>).map(([k, spec]) =>
    spec.kind === "group"
      ? `- ${k} {${spec.keys.join(", ")}} (each ${range(spec.item)}): ${spec.item.what}. Now: ${JSON.stringify(info.current[k])}`
      : `- ${k} (${range(spec)}): ${spec.what}. Now: ${JSON.stringify(info.current[k])}`,
  );
  const standards = (info.standards as any[]).map((t) => `- ${t.id}: ${t.title} (${t.mood}, ${t.feel})`);
  return `Settings:\n${lines.join("\n")}\n\nStandards:\n${standards.join("\n")}\n\nThe listener says: ${words}`;
}

function parseReply(text: string): { summary?: string; patch?: Record<string, unknown>; note?: string } | null {
  const a = text.indexOf("{");
  const b = text.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try {
    return JSON.parse(text.slice(a, b + 1));
  } catch {
    return null;
  }
}

async function vibe($: $, arg: string): Promise<string> {
  const names = VIBE_NAMES.map(([n]) => n);
  if (!arg) {
    const r = await send($, "vibe-get");
    if (!r) return "The Station is still tuning in. Try again in a moment.";
    return `Vibe: ${vibeLabel(r.label)}. Names: ${names.join(", ")}. Or say what you want: /cozy vibe more tritone substitutions`;
  }
  const name = arg.trim().toLowerCase().replace(/\s+/g, "-");
  const named = VIBE_NAMES.find(([n]) => n === name);
  if (named) {
    const r = await send($, JSON.stringify({ cmd: "vibe-name", name }));
    if (!r) return "The Station is still tuning in. Try again in a moment.";
    if (!r.ok) return `Station: ${r.error}`;
    const what = named[1];
    return `♪ Vibe: ${name} (${what}). The new Standard plays next; the rest is heard within a bar or two.`;
  }
  const info = await send($, "vibe-info");
  if (!info?.settings) return "The Station is still tuning in. Try again in a moment.";
  const titles: Record<string, string> = Object.fromEntries((info.standards as any[]).map((t) => [t.id, t.title]));

  // A JSON patch, by hand (undocumented).
  if (arg.trim().startsWith("{")) {
    let patch: unknown;
    try {
      patch = JSON.parse(arg);
    } catch {
      return "That JSON doesn't parse.";
    }
    const r = await send($, JSON.stringify({ cmd: "vibe", patch }));
    if (!r?.ok) return `Station: ${r?.error ?? "no answer"}`;
    return r.changes.length ? `♪ ${describeChanges(r.changes, titles)}.` : "Nothing changed.";
  }

  // Anything else: the listener's own words, read by Haiku.
  const reply = await $.model.complete({
    model: "haiku",
    system: VIBE_SYSTEM,
    prompt: vibePrompt(info, arg),
    maxTokens: 800,
    timeoutMs: 30_000,
  });
  if (!reply.isAnswered) return `Couldn't read that (${reply.reason}). Nothing changed. Names: ${names.join(", ")}.`;
  const answer = parseReply(reply.text);
  if (!answer) return `Couldn't read that: the model didn't answer with settings. Nothing changed.`;
  if (!answer.patch || !Object.keys(answer.patch).length) return `${answer.note ?? "Nothing to change."} Names: ${names.join(", ")}.`;
  const words = (answer.summary || arg).trim();
  const r = await send($, JSON.stringify({ cmd: "vibe", patch: answer.patch, words }));
  if (!r) return "The Station stopped answering. Nothing changed.";
  if (!r.ok) return `Couldn't apply that (${r.error}). Nothing changed.`;
  if (!r.changes.length) return `Already there (${words}).`;
  return `♪ ${words}: ${describeChanges(r.changes, titles)}.`;
}

function nowParts(n: CozyNow): string[] {
  return [
    n.title ?? n.standard,
    n.title ? `on ${n.standard}` : null,
    `${n.key}, ${n.bpm} BPM`,
    n.chord,
    `bar ${n.bar}/${n.bars}`,
    n.jamming ? "jamming" : n.stay ? "staying" : null,
    `vol ${Math.round(n.volume * 100)}`,
  ].filter((p): p is string => Boolean(p));
}

export const register: Register = (on) => {
  on("session.start", async ($, e, next) => {
    const started = await next(e);
    try {
      await $.command.register({
        name: "cozy",
        description: "Play lo-fi beats while Claude works (start/stop, next, pause, vol, stay, vibe)",
        argumentHint: "[next|pause|vol N|stay|vibe|stop]",
        immediate: true,
      });
    } catch (err) {
      $.ui.log(`/cozy is taken: ${String((err as Error)?.message ?? err)}`, { to: "debug" });
    }
    // Follow the machine's one player, whoever started it. A reload of this
    // module cancels the old timer, and the band plays on.
    await setup($);
    $.clock.every(250, () => {
      if (!polling && Date.now() >= pollAgainAt) void poll($);
    });
    return started;
  });

  on("session.end", async ($, e, next) => {
    // The band plays on for the other sessions; this one stops checking in.
    // Only a Jam held here is given up.
    // Leaving Claude Code (an exit, Ctrl+C, a signal): say so, and the player
    // stops at once if this was the last session, rather than ~10 s later.
    // A /clear or a resume goes on in this process, so it keeps its place.
    // A player that's up but not answering mustn't hold the exit: give it at
    // most a second, or half what's left of the end's time, and move on. The
    // check-ins stop either way, so it still goes when they run out.
    const leaving = (async () => {
      if (jamOpen) await jamEnd($);
      if (e.reason !== "clear" && e.reason !== "resume") await send($, "bye");
    })().catch(() => {});
    const wait = Math.max(0, Math.min(1000, next.budget.remainingMs / 2));
    await Promise.race([leaving, $.clock.sleep(wait, { signal: next.signal }).catch(() => {})]);
    return next(e);
  });

  on("command.run", { command: "cozy" }, async ($, e) => ({ text: await run($, e.args) }));

  on("prompt.autocomplete", async ($, e, next) => {
    const below = await next(e);
    if (e.text.startsWith("/cozy vibe ") && e.start === 11) {
      const names = VIBE_NAMES.filter(([name]) => name.startsWith(e.token)).map(([name, what]) => ({ text: name, description: what }));
      return { suggestions: [...below.suggestions, ...names] };
    }
    if (!e.text.startsWith("/cozy ") || e.start !== 6) return below;
    const mine = SUBCOMMANDS.filter(([name]) => name.startsWith(e.token)).map(([name, what]) => ({
      text: name,
      description: what,
    }));
    return { suggestions: [...below.suggestions, ...mine] };
  });

  on("ui.render", { component: "Pane", requestId: JAM_PANE }, async ($, e) => {
    const { Box, Text, Client } = $.ui.resolve(e) as any;
    const [n, play] = await Promise.all([read($, now), read($, jamPlay)]);
    if (!n || !play) return <Text dimColor>Tuning in…</Text>;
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
    );
  });

  // While the Jam is open, keys typed at the prompt play: no click needed.
  // Every printable key is kept out of the box, so it stays empty and
  // Escape there closes the Jam.
  on("prompt.edit", async ($, e, next) => {
    const k = e.key;
    if (!jamOpen || !k || k.ctrl || (k as any).meta || ([...k.key].length !== 1 && k.key !== "space")) return next(e);
    await jamKey($, k.key, !!k.shift);
    return { text: e.text, cursor: e.cursor };
  });

  on("ui.message", async ($, e, next) => {
    if (e.requestId === JAM_PANE) await onJamPost($, e.data);
    return next(e);
  });

  on("ui.close", async ($, e, next) => {
    const closed = await next(e);
    if (e.id === JAM_PANE) await jamEnd($);
    return closed;
  });

  on("ui.render", { component: "AbovePrompt" }, async ($, e, next) => {
    const s = await read($, status);
    if (s.kind === "off") return next(e);
    const n = await read($, now);
    const { Box, Text } = $.ui.resolve(e);
    let row;
    if (s.kind === "error") {
      row = (
        <Text color="warning" wrap="truncate-end">
          ♪ Station stopped: {s.message} · /cozy to restart
        </Text>
      );
    } else if (s.kind === "starting" || !n) {
      row = (
        <Text dimColor wrap="truncate-end">
          ♪ Tuning in… (the first start downloads samples)
        </Text>
      );
    } else {
      const parts = nowParts(n);
      row = (
        <Text wrap="truncate-end">
          <Text color="claude">♪ {n.paused ? "❚❚" : "▶"} </Text>
          <Text dimColor>{parts.join(" · ")}</Text>
        </Text>
      );
    }
    const below = await next(e);
    return (
      <Box flexDirection="column">
        {below}
        <Box>{row}</Box>
      </Box>
    );
  });
};
