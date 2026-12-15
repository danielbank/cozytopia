/**
 * The Room model's eval: builds requests shaped like CozytopiaClient's from
 * the scripted cases (./datasets/rooms), streams each answer and scores it
 * with the app's parser. New rooms must parse to a `Room` root with no
 * unresolved refs and no validation errors; Patches must do the same once
 * merged into their base, and must (or must not) switch place.
 */

import OpenAI from "openai";
import { createParser } from "@openuidev/react-lang";
import { RECORDED_SCENES, patchPromptOptions, roomPromptOptions } from "@/room/scenes";
import { boardContext } from "@/room/board/delivery";
import { makeSticky, makeVibe, type BoardSticky } from "@/room/board/model";
import { roomLibrary } from "@/room/library";
import { isNewRoom, mergePatch, stillOf } from "@/room/patch";
import { siteRooms } from "@/room/readRooms";
import { RAINY_TOKYO } from "@/room/streams";
import { bulbOf } from "@/room/throw";
import { EMPTY_ROOM, vibeContext, type VibeSettings } from "@/room/vibeSettings";
import { CASES, type Case } from "./datasets/rooms";
import { median } from "./util";
import { MAX_OUTPUT_TOKENS } from "@/app/api/generate/models";

export { CASES, type Case };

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
export function boardOf(program: string, vibe: string): BoardSticky[] {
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

export interface Built {
  system: "full" | "patch";
  prompt: string;
  base: string | null;
  board: BoardSticky[];
}

export function build(c: Case): Built {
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

export interface Score {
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
export function score(c: Case, out: string, error?: string, recorded?: string | null): Score {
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

/** The two system prompts (new room, Patch) from the room library and the rooms on disk; registers each still's lamps. */
export function roomSystems(): Record<Built["system"], string> {
  const rooms = siteRooms();
  registerLamps(rooms);
  return { full: roomLibrary.prompt(roomPromptOptions(rooms)), patch: roomLibrary.prompt(patchPromptOptions(rooms)) };
}

export async function runOne(client: OpenAI, model: string, c: Case, run: number, systems: Record<Built["system"], string>, reasoning?: string): Promise<Result> {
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
      max_completion_tokens: MAX_OUTPUT_TOKENS,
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

const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : "n/a");
export const secs = (ms: number) => (Number.isNaN(ms) ? "n/a" : `${(ms / 1000).toFixed(1)}s`);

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
export function issues(results: Result[]): string {
  return results
    .filter((r) => !r.valid || r.task || r.style.length)
    .map((r) => `${r.label} ${r.case}#${r.run}: ${[...r.problems, ...(r.task ? [`task: ${r.task}`] : []), ...r.style.map((s) => `style: ${s}`)].join("; ")}`)
    .join("\n");
}

export function registerLamps(rooms: ReturnType<typeof siteRooms>) {
  for (const r of rooms) if (r.manifest) lampsByStill.set(r.id, (r.manifest.lamps ?? []).map((l) => l.name));
}
