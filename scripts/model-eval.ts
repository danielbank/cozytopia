/**
 * Model eval: which models write valid Cozytopia programs, and how fast.
 *
 * Sends the app's own system prompts (built from the room library and the
 * rooms on disk) and requests shaped like CozytopiaClient's, streams each answer,
 * and scores it with the app's parser: new rooms must parse to a `Room` root
 * with no unresolved refs and no validation errors; Patches must do the same
 * once merged into their base, and must (or must not) switch place.
 *
 *   set -a; source .env; set +a
 *   npx vite-node --config vitest.config.ts scripts/model-eval.ts -- \
 *     --models google/gemini-3.7-flash,anthropic/claude-haiku-5.5 --runs 1 --out /tmp/eval
 *
 * Options: --models (comma list), --runs (per case), --only (case id prefix),
 * --rescore <results.jsonl> (re-score saved outputs with the current checks),
 * --concurrency (per model, default 3), --out (directory for results.jsonl and
 * outputs), --reasoning (low|minimal|none: sent as reasoning_effort; default:
 * whatever the route sends, i.e. nothing). Reads OPENAI_BASE_URL and
 * AI_GATEWAY_API_KEY (or OPENAI_API_KEY) from the environment.
 */

import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import OpenAI from "openai";
import { createParser } from "@openuidev/react-lang";
import { RECORDED_SCENES, patchPromptOptions, roomPromptOptions } from "@/room/scenes";
import { boardContext } from "@/room/board/delivery";
import { makeSticky, makeVibe, type BoardSticky } from "@/room/board/model";
import { roomLibrary } from "@/room/library";
import { isNewRoom, mergePatch, stillOf } from "@/room/patch";
import { readRooms } from "@/room/readRooms";
import { RAINY_TOKYO } from "@/room/streams";
import { bulbOf } from "@/room/throw";
import { EMPTY_ROOM, vibeContext, type VibeSettings } from "@/room/vibeSettings";

// --- Cases ------------------------------------------------------------------

interface NewCase {
  id: string;
  kind: "new";
  request: string;
  /** Stills that fit (any is fine); empty = any known still. */
  stills?: string[];
  /** A check on the program beyond validity, e.g. "has a Timer". */
  check?: (program: string) => string | null;
}

interface PatchCase {
  id: string;
  kind: "patch";
  request: string;
  /** The base scene's id in RECORDED_SCENES. */
  base: string;
  /** Should the answer move to a different place (a whole new room)? */
  newRoom: boolean;
  check?: (patch: string, base: string, board: BoardSticky[]) => string | null;
}

type Case = NewCase | PatchCase;

const has = (re: RegExp, why: string) => (p: string) => (re.test(p) ? null : why);

const CASES: Case[] = [
  { id: "new-tokyo", kind: "new", request: "a rainy Tokyo apartment late at night, slow piano", stills: ["kachidoki-panoramic-nook"] },
  { id: "new-paris", kind: "new", request: "a little room in Paris on a rainy afternoon with a flute melody", stills: ["room-611-opera"] },
  { id: "new-maui", kind: "new", request: "a veranda in Maui at sunset with bossa nova", stills: ["hana-kai-veranda"] },
  { id: "new-sf-fog", kind: "new", request: "a foggy San Francisco morning with coffee", stills: ["sf-parlor-balcony"] },
  { id: "new-teahouse", kind: "new", request: "a quiet mountain teahouse with snow outside", stills: ["jiuzhaigou-tatami-parlor"] },
  { id: "new-treehouse", kind: "new", request: "a treehouse in a thunderstorm at night" },
  { id: "new-beach-hut", kind: "new", request: "a sunny beach hut, with a homework checklist", check: has(/- \[ \]/, "no checklist") },
  { id: "new-library", kind: "new", request: "a cozy library on a snowy evening, slow and quiet" },
  { id: "new-cabin", kind: "new", request: "a cabin in the woods with a crackling fireplace" },
  { id: "new-bedtime", kind: "new", request: "somewhere calm to read before bed" },
  { id: "study-maths", kind: "new", request: "a checklist for my maths homework", check: has(/- \[ \]/, "no checklist") },
  { id: "study-block", kind: "new", request: "a 25-minute study block", check: has(/=\s*Timer\(\s*25\b/, "no 25-minute Timer") },
  { id: "study-spanish", kind: "new", request: "help me revise for my Spanish vocab test in a cozy café" },
  { id: "patch-snow", kind: "patch", base: "rainy-tokyo-2am", newRoom: false, request: "make it snow", check: (p) => (/=\s*Snow\(/.test(p) ? null : "no Snow") },
  { id: "patch-slower", kind: "patch", base: "rainy-tokyo-2am", newRoom: false, request: "slower and quieter", check: (p) => (/=\s*Track\(/.test(p) ? null : "Track not re-declared") },
  { id: "patch-flute", kind: "patch", base: "candle-cabin", newRoom: false, request: "add a flute", check: (p) => (/Player\(\s*"lead"\s*,\s*"flute"/.test(p) ? null : "no flute lead") },
  {
    id: "patch-tick",
    kind: "patch",
    base: "rainy-tokyo-2am",
    newRoom: false,
    request: "tick the first item on my list",
    check: (p, _b, board) => {
      const id = board.find((s) => s.kind === "study")!.id;
      return new RegExp(`Sticky\\(.*\\[x\\] Read chapter 4.*"${id}"\\s*\\)`).test(p) ? null : "first item not ticked in place";
    },
  },
  {
    id: "patch-clear",
    kind: "patch",
    base: "foggy-bay",
    newRoom: false,
    request: "clear my board",
    check: (p, _b, board) => {
      const ids = board.filter((s) => s.kind === "study").map((s) => s.id);
      const removed = /=\s*Remove\(\s*\[([^\]]*)\]/.exec(p)?.[1] ?? "";
      const missing = ids.filter((id) => !removed.includes(`"${id}"`));
      const timer = board.find((s) => s.kind === "timer")!.id;
      if (removed.includes(timer)) return "removed the timer";
      return missing.length ? `didn't remove ${missing.join(", ")}` : null;
    },
  },
  { id: "patch-break", kind: "patch", base: "foggy-bay", newRoom: false, request: "add a 5 minute break timer", check: (p) => (/=\s*Timer\(\s*5\b/.test(p) ? null : "no 5-minute Timer") },
  { id: "patch-night", kind: "patch", base: "snowy-teahouse", newRoom: false, request: "make it night and add drums", check: (p) => (/Player\(\s*"drums"/.test(p) ? null : "no drums") },
  { id: "patch-paris", kind: "patch", base: "rainy-tokyo-2am", newRoom: true, request: "take me to a café in Paris instead" },
];

// --- Requests, shaped like CozytopiaClient's --------------------------------------

/** The settings a program sets, roughly as the room would show them. */
function settingsOf(program: string): VibeSettings {
  const v: VibeSettings = structuredClone(EMPTY_ROOM);
  const num = (s: string | undefined, d: number) => (s !== undefined && s.trim() !== "" && !Number.isNaN(Number(s)) ? Number(s) : d);
  for (const line of program.split("\n")) {
    const m = /^\s*\w+\s*=\s*(\w+)\((.*)\)\s*$/.exec(line);
    if (!m) continue;
    const args = m[2]!.split(",").map((a) => a.trim().replace(/^"|"$/g, ""));
    switch (m[1]) {
      case "Scene":
        v.hour = num(args[1], v.hour);
        break;
      case "Rain":
        v.rain = num(args[0], 0.5);
        v.wind = num(args[1], v.wind);
        break;
      case "Snow":
        v.snow = num(args[0], 0.5);
        break;
      case "Lamp":
        v.lamps[args[0]!] = { bulb: bulbOf(args[1]) ?? "warm", level: num(args[2], 0.8) };
        break;
      case "Track":
        v.standard = args[0]!;
        v.bpm = num(args[1], v.bpm);
        break;
      case "Player":
        if (args[0]! in v.parts) v.parts[args[0] as keyof VibeSettings["parts"]] = true;
        if (args[1]) v.leadVoice = args[1] as VibeSettings["leadVoice"];
        break;
      case "Bed":
        if (args[0]! in v.beds) v.beds[args[0] as keyof VibeSettings["beds"]] = num(args[1], 0.5);
        break;
    }
  }
  return v;
}

/** The board a user would have after keeping a scene's stickies (so they're listed with ids). */
function boardOf(program: string, vibe: string): BoardSticky[] {
  const list: BoardSticky[] = [makeVibe(vibe)];
  let n = 0;
  for (const line of program.split("\n")) {
    const sticky = /^\s*\w+\s*=\s*Sticky\(\s*("(?:[^"\\]|\\.)*")\s*,\s*"(\w+)"/.exec(line);
    if (sticky) list.push(makeSticky({ id: `s-${(++n).toString(36)}k${n * 7}q`, text: JSON.parse(sticky[1]!) as string, color: sticky[2] as BoardSticky["color"] }));
    const timer = /^\s*\w+\s*=\s*Timer\(\s*(\d+)\s*(?:,\s*("(?:[^"\\]|\\.)*"))?/.exec(line);
    if (timer)
      list.push(
        makeSticky({ id: `t-${(++n).toString(36)}m${n * 3}x`, kind: "timer", text: timer[2] ? (JSON.parse(timer[2]) as string) : "", timer: { minutes: Number(timer[1]), endsAt: null, leftMs: null, done: false, endedAt: null } }),
      );
  }
  return list;
}

const SCENES = [RAINY_TOKYO, ...RECORDED_SCENES.filter((s) => s.id !== RAINY_TOKYO.id)];

interface Built {
  system: "full" | "patch";
  prompt: string;
  base: string | null;
  board: BoardSticky[];
}

function build(c: Case): Built {
  if (c.kind === "new") {
    const board = [makeVibe(c.request)];
    return { system: "full", prompt: `${c.request}\n\n${boardContext(board)}\n\n${vibeContext(EMPTY_ROOM, {})}`, base: null, board };
  }
  const scene = SCENES.find((s) => s.id === c.base);
  if (!scene) throw new Error(`No scene ${c.base}`);
  const board = boardOf(scene.program, c.request);
  const request = `${c.request}\n\n${boardContext(board)}\n\n${vibeContext(settingsOf(scene.program), {})}`;
  return { system: "patch", prompt: `The room's current program:\n${scene.program}\n\nThe user's request: ${request}`, base: scene.program, board };
}

// --- Scoring ----------------------------------------------------------------

const parser = createParser(roomLibrary.toJSONSchema());

interface Validity {
  ok: boolean;
  problems: string[];
  orphaned: string[];
}

function validate(program: string): Validity {
  const problems: string[] = [];
  let orphaned: string[] = [];
  try {
    const r = parser.parse(program);
    orphaned = r.meta.orphaned;
    if (!r.root) problems.push("no root");
    else if (r.root.typeName !== "Room") problems.push(`root is ${r.root.typeName}`);
    if (r.meta.incomplete) problems.push("incomplete");
    if (r.meta.unresolved.length) problems.push(`unresolved: ${r.meta.unresolved.join(", ")}`);
    for (const e of r.meta.errors) problems.push(`${e.statementId ?? e.component}: ${e.message.split("\n")[0]}`);
  } catch (e) {
    problems.push(`threw: ${(e as Error).message}`);
  }
  return { ok: problems.length === 0, problems, orphaned };
}

/** What the client does to a streamed answer: drop a code fence. */
const unfence = (s: string) => s.replace(/^\s*```[a-z]*\n?/i, "").replace(/```\s*$/, "");

/** A complete `x = Player(...)` line (one the next line has closed). */
const PLAYER_DONE = /^\s*\w+\s*=\s*Player\(.*\)\s*\n/m;

/** Lamp names per still, from the rooms on disk (set in main). */
const lampsByStill = new Map<string, string[]>();

const calls = (p: string, comp: string) => p.split("\n").filter((l) => new RegExp(`^\\s*\\w+\\s*=\\s*${comp}\\(`).test(l));

/** The system prompt's softer rules (not validity): what a careful model would also get right. */
function styleIssues(c: Case, patch: string, program: string, base: string | null, newRoom: boolean): string[] {
  const out: string[] = [];
  const whole = c.kind === "new" || newRoom;
  if (whole) {
    const players = calls(program, "Player").length;
    const beds = calls(program, "Bed").length;
    const stickies = calls(program, "Sticky").length;
    if (players < 2 || players > 4) out.push(`${players} Players`);
    if (beds < 1 || beds > 2) out.push(`${beds} Beds`);
    if (c.id !== "study-block" && (stickies < 1 || stickies > 3)) out.push(`${stickies} Stickies`);
    if (calls(program, "Rain").length && calls(program, "Snow").length) out.push("Rain and Snow");
    if (/Player\(\s*"lead"\s*\)/.test(program)) out.push("lead without a voice");
    if (/Scene\([^\n]*"UTC"/.test(program)) out.push('"UTC" time zone (the rule says "local")');
  }
  const suggests = calls(program, "Suggest").length;
  if (!calls(program, "Radio").length || suggests < 2 || suggests > 3) out.push(`Radio with ${suggests} Suggests`);
  if (c.kind === "patch" && !newRoom && !calls(patch, "Radio").length) out.push("Radio not re-declared");
  const still = stillOf(program);
  const lamps = still ? lampsByStill.get(still) : undefined;
  for (const l of calls(program, "Lamp")) {
    const name = /Lamp\(\s*"([^"]*)"/.exec(l)?.[1];
    if (lamps && name && !lamps.includes(name)) out.push(`unknown lamp "${name}" in ${still}`);
  }
  if (base && !newRoom) {
    const was = new Set(base.split("\n").map((l) => l.trim()));
    const repeats = patch.split("\n").filter((l) => l.trim() && was.has(l.trim())).length;
    if (repeats > 2) out.push(`repeats ${repeats} unchanged statements`);
  }
  return out;
}

interface Score {
  valid: boolean;
  problems: string[];
  orphaned: string[];
  newRoom?: boolean;
  newRoomOk?: boolean;
  task: string | null;
  style: string[];
  still: string | null;
  stillOk: boolean | null;
}

/** Scores an answer; `recorded` is the base the model actually saw (when re-scoring after the scenes changed). */
function score(c: Case, out: string, error?: string, recorded?: string | null): Score {
  const built = build(c);
  const b = recorded ? { ...built, base: recorded, board: boardOf(recorded, c.request) } : built;
  let v: Validity;
  let newRoom = false;
  let newRoomOk: boolean | undefined;
  let task: string | null = null;
  let program = out;
  if (c.kind === "new") {
    v = validate(out);
    task = c.check?.(out) ?? null;
  } else {
    newRoom = isNewRoom(b.base!, out);
    newRoomOk = newRoom === c.newRoom;
    // As the client does: a different place replaces the room; anything else merges.
    program = newRoom ? out : mergePatch(b.base!, out, false);
    v = validate(program);
    if (!newRoomOk) v.problems.push(newRoom ? "switched place" : "stayed in place");
    task = c.check?.(out, b.base!, b.board) ?? null;
  }
  if (error) v.problems.unshift(`error: ${error}`);
  const still = stillOf(program);
  const stills = c.kind === "new" ? c.stills : undefined;
  return {
    valid: v.problems.length === 0,
    problems: v.problems,
    orphaned: v.orphaned,
    newRoom: c.kind === "patch" ? newRoom : undefined,
    newRoomOk,
    task,
    style: styleIssues(c, out, program, b.base, newRoom),
    still,
    stillOk: stills?.length ? still !== null && stills.includes(still) : null,
  };
}

export interface Result extends Score {
  model: string;
  /** The model, plus `@effort` when run with a reasoning effort. */
  label: string;
  case: string;
  kind: Case["kind"];
  run: number;
  ttfbMs: number | null;
  firstPlayerMs: number | null;
  totalMs: number;
  chars: number;
  promptTokens?: number;
  cachedTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
  cost?: number;
  error?: string;
  output: string;
  /** The Patch's base program, as sent. */
  base?: string | null;
}

// --- Running ----------------------------------------------------------------

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const DEFAULT_MODELS = [
  "google/gemini-3.7-flash",
  "anthropic/claude-haiku-5.5",
  "openai/gpt-5.6-luna",
  "google/gemini-3.1-flash-lite",
  "openai/gpt-5.4-mini",
  "deepseek/deepseek-v4-flash",
];

async function runOne(client: OpenAI, model: string, c: Case, run: number, systems: Record<Built["system"], string>, reasoning?: string): Promise<Result> {
  const b = build(c);
  const t0 = performance.now();
  let ttfb: number | null = null;
  let firstPlayer: number | null = null;
  let acc = "";
  let usage: Record<string, unknown> | undefined;
  let error: string | undefined;
  try {
    const stream = await client.chat.completions.create({
      model,
      stream: true,
      stream_options: { include_usage: true },
      max_completion_tokens: 8000,
      ...(reasoning ? { reasoning_effort: reasoning as "low" } : {}),
      messages: [
        { role: "system", content: systems[b.system] },
        { role: "user", content: b.prompt },
      ],
    });
    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta?.content ?? "";
      if (delta) {
        if (ttfb === null) ttfb = performance.now() - t0;
        acc += delta;
        if (firstPlayer === null && PLAYER_DONE.test(acc)) firstPlayer = performance.now() - t0;
      }
      if (chunk.usage) usage = chunk.usage as unknown as Record<string, unknown>;
    }
  } catch (e) {
    error = (e as Error).message.slice(0, 300);
  }
  const totalMs = performance.now() - t0;
  const out = unfence(acc);
  // A Player on the stream's last line is complete once the stream ends.
  if (firstPlayer === null && PLAYER_DONE.test(out + "\n")) firstPlayer = totalMs;
  const details = usage?.prompt_tokens_details as { cached_tokens?: number } | undefined;
  const completion = usage?.completion_tokens_details as { reasoning_tokens?: number } | undefined;
  return {
    model,
    label: reasoning ? `${model}@${reasoning}` : model,
    case: c.id,
    kind: c.kind,
    run,
    ...score(c, out, error),
    base: b.base,
    ttfbMs: ttfb,
    firstPlayerMs: firstPlayer,
    totalMs,
    chars: out.length,
    promptTokens: usage?.prompt_tokens as number | undefined,
    cachedTokens: details?.cached_tokens,
    completionTokens: usage?.completion_tokens as number | undefined,
    reasoningTokens: completion?.reasoning_tokens,
    cost: typeof usage?.cost === "number" ? usage.cost : undefined,
    error,
    output: out,
  };
}

async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(Array.from({ length: n }, async () => {
    for (let x = queue.shift(); x !== undefined; x = queue.shift()) await fn(x);
  }));
}

const median = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};
const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : "n/a");
const secs = (ms: number) => (Number.isNaN(ms) ? "n/a" : `${(ms / 1000).toFixed(1)}s`);

export function summarize(results: Result[]): string {
  const rows = [
    "| model | valid | new-room valid | Patch valid | task ok | clean | still ok | median TTFB | median first Player (new rooms) | median total | median out tokens (reasoning) | $/new room | $ total |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|",
  ];
  const nums = (xs: (number | null | undefined)[]) => xs.filter((x): x is number => typeof x === "number");
  for (const label of [...new Set(results.map((r) => r.label))]) {
    const rs = results.filter((r) => r.label === label);
    const news = rs.filter((r) => r.kind === "new");
    const patches = rs.filter((r) => r.kind === "patch");
    const stills = rs.filter((r) => r.stillOk !== null);
    const costs = nums(news.map((r) => r.cost));
    const total = rs.reduce((s, r) => s + (r.cost ?? 0), 0);
    const cells = [
      label,
      pct(rs.filter((r) => r.valid).length, rs.length),
      pct(news.filter((r) => r.valid).length, news.length),
      pct(patches.filter((r) => r.valid).length, patches.length),
      pct(rs.filter((r) => r.valid && !r.task).length, rs.length),
      pct(rs.filter((r) => r.valid && !r.task && !r.style.length).length, rs.length),
      pct(stills.filter((r) => r.stillOk).length, stills.length),
      secs(median(nums(rs.map((r) => r.ttfbMs)))),
      secs(median(nums(news.map((r) => r.firstPlayerMs)))),
      secs(median(rs.map((r) => r.totalMs))),
      `${median(nums(rs.map((r) => r.completionTokens)))} (${median(nums(rs.map((r) => r.reasoningTokens ?? 0)))})`,
      costs.length ? `$${median(costs).toFixed(4)}` : "n/a",
      `$${total.toFixed(3)}`,
    ];
    rows.push(`| ${cells.join(" | ")} |`);
  }
  return rows.join("\n");
}

/** Every failure, task miss and style issue, one line per result. */
function issues(results: Result[]): string {
  return results
    .filter((r) => !r.valid || r.task || r.style.length)
    .map((r) => `${r.label} ${r.case}#${r.run}: ${[...r.problems, ...(r.task ? [`task: ${r.task}`] : []), ...r.style.map((s) => `style: ${s}`)].join("; ")}`)
    .join("\n");
}

function registerLamps(rooms: ReturnType<typeof readRooms>) {
  for (const r of rooms) if (r.manifest) lampsByStill.set(r.id, (r.manifest.lamps ?? []).map((l) => l.name));
}

/** Re-score saved results with the current checks (no model calls). */
function rescore(file: string) {
  registerLamps(readRooms());
  const results = readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const r = JSON.parse(line) as Result;
      const c = CASES.find((x) => x.id === r.case);
      return c ? { ...r, label: r.label ?? r.model, ...score(c, r.output, r.error, r.base) } : null;
    })
    .filter((r): r is Result => r !== null);
  console.log(`${summarize(results)}\n\n${issues(results)}`);
}

async function main() {
  const again = arg("rescore");
  if (again) return rescore(again);
  const apiKey = process.env.AI_GATEWAY_API_KEY || process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("Set AI_GATEWAY_API_KEY (or OPENAI_API_KEY): `set -a; source .env; set +a`.");
  const client = new OpenAI({ apiKey, baseURL: process.env.OPENAI_BASE_URL });
  const models = (arg("models") ?? DEFAULT_MODELS.join(",")).split(",").map((m) => m.trim()).filter(Boolean);
  const runs = Number(arg("runs") ?? 1);
  const concurrency = Number(arg("concurrency") ?? 3);
  const only = arg("only");
  const reasoning = arg("reasoning");
  const out = arg("out") ?? path.join(tmpdir(), "cozytopia-model-eval");
  mkdirSync(path.join(out, "outputs"), { recursive: true });

  const rooms = readRooms();
  registerLamps(rooms);
  const systems = { full: roomLibrary.prompt(roomPromptOptions(rooms)), patch: roomLibrary.prompt(patchPromptOptions(rooms)) };
  const hash = createHash("sha256").update(systems.full + systems.patch).digest("hex").slice(0, 12);
  console.log(`system prompts: full ${systems.full.length} chars, patch ${systems.patch.length} chars, hash ${hash}`);

  const cases = CASES.filter((c) => !only || c.id.startsWith(only));
  const jobs = models.flatMap((m) => cases.flatMap((c) => Array.from({ length: runs }, (_, i) => ({ m, c, run: i + 1 }))));
  const results: Result[] = [];
  const file = path.join(out, "results.jsonl");
  await Promise.all(
    models.map((m) =>
      pool(jobs.filter((j) => j.m === m), concurrency, async ({ c, run }) => {
        const r = await runOne(client, m, c, run, systems, reasoning);
        results.push(r);
        appendFileSync(file, JSON.stringify({ ...r, promptHash: hash }) + "\n");
        writeFileSync(path.join(out, "outputs", `${m.replace(/\//g, "__")}--${c.id}--${run}.lang`), r.output);
        console.log(
          `${r.valid ? "ok  " : "FAIL"} ${r.label} ${c.id}#${run} ${secs(r.totalMs)}${r.cost !== undefined ? ` $${r.cost.toFixed(4)}` : ""}${r.task ? ` [task: ${r.task}]` : ""}${r.problems.length ? ` ${r.problems.join("; ").slice(0, 200)}` : ""}`,
        );
      }),
    ),
  );
  console.log(`\n${summarize(results)}\n\n${issues(results)}`);
  console.log(`\nspend: $${results.reduce((s, r) => s + (r.cost ?? 0), 0).toFixed(4)}; results in ${file}`);
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
