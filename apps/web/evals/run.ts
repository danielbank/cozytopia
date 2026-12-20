/**
 * `npm run eval`: the Room model and Planning model suites, gated against the
 * committed baselines in evals/baselines/.
 *
 *   npm run eval                                  # both suites
 *   npm run eval -- --suite rooms --only patch-   # some room cases
 *   npm run eval -- --suite planning --model google/gemini-3.7-flash --reasoning none
 *   npm run eval -- --update-baseline             # accept this run as the new baseline
 *
 * Rooms run each case 3 times (--runs); the gate fails when a deterministic
 * check's pass rate (`clean` aside: it's reported) drops more than 5 points, or a case that always passed a
 * check now passes a third of the time or less. Planning runs each student
 * once; the gate fails on any kind of hard fail a student didn't have. The
 * judges (./judges) report and never fail. Exits 1 when the gate fails.
 *
 * Scenes (--suite scenes, never in the default run: about $1 a run) paint each
 * case through the scene pipeline's first pass, once by default (--runs), and
 * fail when `marked`, `slip-free`, `refusal` or `suitable` drops more than 10
 * points. Brief cases (unsuitable words and edgy-but-fine ones) run the brief
 * only.
 *
 * Reads the eval key from .env.eval.local (AI_GATEWAY_API_KEY, OPENAI_BASE_URL);
 * the environment wins. Logs to local Phoenix when it's running (./phoenix).
 * Other options: --concurrency (default 6), --no-judges, --out (a directory
 * for results.jsonl; default the system temp dir), --today (Planning's date).
 */

import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import OpenAI from "openai";
import { CHECK_PROMPT, checkWords, type Verdict as CheckVerdict } from "@cozytopia/server/check";
import { CHECK_MODEL, GATEWAY_ROOM_MODEL, PLANNING_DEFAULT } from "@cozytopia/server/models";
import { planningPrompt } from "@cozytopia/room/planning/prompt";
import { stepCap, type Level } from "@cozytopia/room/planning/system";
import { VERIFY_PROMPT } from "@/scenes/check";
import { MARK_PROMPT } from "@/scenes/marking";
import { briefPrompt, platePrompt } from "@/scenes/prompts";
import {
  comparePlanning,
  compareRooms,
  compareScenes,
  failKind,
  flagKind,
  rateText,
  type Count,
  type JudgeRate,
  type PlanningBaseline,
  type RoomsBaseline,
  type ScenesBaseline,
  type Verdict,
} from "./gate";
import { judge, MOOD_FIT, PATCH_FAITHFULNESS, PLANNING_JUDGES, ROOM_JUDGES, type Verdict as JudgeVerdict } from "./judges";
import { phoenixBaseUrl, phoenixUp, record, type RecordedRun, type Score } from "./phoenix";
import { runSession, STUDENTS, type SessionResult, type Setup } from "./planning";
import { build, CASES, issues, roomSystems, runOne, secs, summarize, type Case, type Result } from "./rooms";
import { CHECK_CASES, type CheckCase } from "./datasets/checks";
import { BRIEF_CASES, contactSheet, runBriefCase, runScene, SCENE_CASES, type SceneResult } from "./scenes";
import { pool } from "./util";

const ROOT = path.resolve(__dirname, "..");
const BASELINES = path.join(ROOT, "evals", "baselines");

// --- Options --------------------------------------------------------------------

const argv = process.argv.slice(2);
const arg = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const flag = (name: string) => argv.includes(`--${name}`);

/** KEY=VALUE lines from a dotenv file into process.env, without overriding what's set. */
function loadEnv(file: string) {
  if (!existsSync(file)) return false;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || process.env[m[1]!] !== undefined) continue;
    process.env[m[1]!] = m[2]!.replace(/^(["'])(.*)\1$/, "$2");
  }
  return true;
}

/** The commit (with "+" when the tree has changes) and a hash of the system prompt(s), like the traces' prompt_version. */
function promptVersion(...prompts: string[]): string {
  let commit = "nogit";
  try {
    commit = execSync("git rev-parse --short=7 HEAD", { cwd: ROOT }).toString().trim();
    if (execSync("git status --porcelain", { cwd: ROOT }).toString().trim()) commit += "+";
  } catch {
    // Not a checkout: keep "nogit".
  }
  return `${commit}-${createHash("sha256").update(prompts.join("\n")).digest("hex").slice(0, 10)}`;
}

const today = () => new Date().toISOString().slice(0, 10);
const money = (n: number) => `$${n.toFixed(3)}`;

function readBaseline<T>(suite: string): T | null {
  const file = path.join(BASELINES, `${suite}.json`);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : null;
}

function writeBaseline(suite: string, b: object) {
  mkdirSync(BASELINES, { recursive: true });
  writeFileSync(path.join(BASELINES, `${suite}.json`), JSON.stringify(b, null, 2) + "\n");
}

function tally(verdicts: (JudgeVerdict | undefined)[]): Record<string, JudgeRate> {
  const out: Record<string, JudgeRate> = {};
  for (const v of verdicts) {
    if (!v) continue;
    const r = (out[v.judge] ??= { passed: 0, judged: 0 });
    r.judged++;
    if (v.pass) r.passed++;
  }
  return out;
}

const asScore = (v: JudgeVerdict): Score => ({ label: v.label, score: v.pass ? 1 : 0, explanation: v.explanation });
const check = (ok: boolean | null, failed = "fail"): Score =>
  ok === null ? { label: "n/a", score: null } : { label: ok ? "pass" : failed, score: ok ? 1 : 0 };

interface SuiteRun<B> {
  baseline: B;
  verdict: Verdict | null;
  cost: number;
}

async function logToPhoenix(make: () => Parameters<typeof record>[0]) {
  if (!(await phoenixUp())) {
    console.log(
      `\nPhoenix isn't running at ${phoenixBaseUrl()}, so this run isn't logged there (start it with \`uvx arize-phoenix serve\`).`,
    );
    return;
  }
  try {
    const id = await record(make());
    console.log(`\nLogged to Phoenix: ${phoenixBaseUrl()} (experiment ${id})`);
  } catch (e) {
    console.log(`\nCouldn't log to Phoenix: ${(e as Error).message}`);
  }
}

// --- Rooms ----------------------------------------------------------------------

/** The four deterministic checks per run, by name. `still` is null for cases that don't name stills. */
function roomChecks(r: Result): Record<string, boolean | null> {
  return {
    valid: r.valid,
    task: r.valid && !r.task,
    still: r.stillOk,
    clean: r.valid && !r.task && !r.style.length,
  };
}

async function roomsSuite(
  client: OpenAI,
  opts: { runs: number; concurrency: number; only?: string; judges: boolean; out: string },
): Promise<SuiteRun<RoomsBaseline>> {
  const model = arg("model") ?? GATEWAY_ROOM_MODEL;
  const reasoning = arg("reasoning") ?? "";
  const systems = roomSystems();
  const version = promptVersion(systems.full, systems.patch);
  const cases = CASES.filter((c) => !opts.only || c.id.startsWith(opts.only));
  console.log(`\n# Rooms: ${model}${reasoning ? `@${reasoning}` : ""}, ${cases.length} cases × ${opts.runs}, prompt ${version}`);

  const jobs = cases.flatMap((c) => Array.from({ length: opts.runs }, (_, i) => ({ c, run: i + 1 })));
  const done: { c: Case; r: Result; verdict?: JudgeVerdict }[] = [];
  await pool(jobs, opts.concurrency, async ({ c, run }) => {
    const r = await runOne(client, model, c, run, systems, reasoning || undefined);
    let verdict: JudgeVerdict | undefined;
    if (opts.judges && r.valid) {
      const whole = c.kind === "new" || r.newRoom;
      verdict = whole
        ? await judge(client, MOOD_FIT, `Request: ${c.request}\n\nRoom:\n${r.output}`)
        : await judge(client, PATCH_FAITHFULNESS, `Current room:\n${r.base}\n\nRequest: ${c.request}\n\nPatch:\n${r.output}`);
    }
    done.push({ c, r, verdict });
    appendFileSync(path.join(opts.out, "rooms.jsonl"), JSON.stringify({ ...r, judge: verdict }) + "\n");
    const failed = Object.entries(roomChecks(r))
      .filter(([, ok]) => ok === false)
      .map(([k]) => k);
    console.log(
      `${failed.length ? "FAIL" : "ok  "} ${c.id}#${run} ${secs(r.totalMs)}${failed.length ? ` [${failed.join(", ")}]` : ""}${r.task ? ` task: ${r.task}` : ""}${r.problems.length ? ` ${r.problems.join("; ").slice(0, 160)}` : ""}${verdict ? ` · ${verdict.judge}: ${verdict.label}` : ""}`,
    );
  });

  const results = done.map((d) => d.r);
  const checks: RoomsBaseline["checks"] = {};
  for (const { c, r } of done) {
    for (const [name, ok] of Object.entries(roomChecks(r))) {
      if (ok === null) continue;
      const count: Count = ((checks[name] ??= {})[c.id] ??= [0, 0]);
      count[1]++;
      if (ok) count[0]++;
    }
  }
  const judges = tally(done.map((d) => d.verdict));
  const cost = done.reduce((s, d) => s + (d.r.cost ?? 0) + (d.verdict?.cost ?? 0), 0);
  const now: RoomsBaseline = {
    suite: "rooms",
    model,
    reasoning,
    promptVersion: version,
    date: today(),
    cost: Number(cost.toFixed(4)),
    runsPerCase: opts.runs,
    judges,
    checks,
  };

  console.log(`\n${summarize(results)}\n`);
  const list = issues(results);
  if (list) console.log(`${list}\n`);
  for (const j of ROOM_JUDGES) console.log(`judge ${j.name}: ${rateText(judges[j.name])} of ${judges[j.name]?.judged ?? 0}`);
  for (const d of done)
    if (d.verdict && !d.verdict.pass) console.log(`  ${d.c.id}#${d.r.run} ${d.verdict.judge} ${d.verdict.label}: ${d.verdict.explanation}`);

  await logToPhoenix(() => ({
    dataset: opts.only ? `cozytopia-rooms (only ${opts.only})` : "cozytopia-rooms",
    description: "The Room model's scripted cases (evals/datasets/rooms.ts).",
    examples: cases.map((c) => ({
      id: c.id,
      input: { kind: c.kind, request: c.request, ...(c.kind === "patch" ? { base: c.base, newRoom: c.newRoom } : {}) },
    })),
    runs: done.map(({ c, r, verdict }): RecordedRun => ({
      exampleId: c.id,
      output: {
        program: r.output,
        problems: r.problems,
        task: r.task,
        style: r.style,
        still: r.still,
        totalMs: Math.round(r.totalMs),
        cost: r.cost,
      },
      scores: {
        ...Object.fromEntries(Object.entries(roomChecks(r)).map(([k, ok]) => [k, check(ok)])),
        ...(verdict ? { [verdict.judge]: asScore(verdict) } : {}),
      },
    })),
    repetitions: opts.runs,
    experimentName: `rooms ${model}${reasoning ? `@${reasoning}` : ""} ${version}`,
    metadata: { model, reasoning, promptVersion: version },
    judges: ROOM_JUDGES.map((j) => j.name),
  }));

  const base = readBaseline<RoomsBaseline>("rooms");
  return { baseline: now, verdict: base ? compareRooms(base, now) : null, cost };
}

// --- Planning -------------------------------------------------------------------

/** What a Planning judge reads: the student's setup, each question and answer, and the plan as built. */
function sessionMaterial(r: SessionResult): string {
  const student = STUDENTS[r.student]!;
  const old = (student.board ?? []).map(
    (s) =>
      `- ${s.kind === "countdown" ? `${s.text}: ${(s.countdown?.events ?? []).map((e) => `${e.label} ${e.date}`).join("; ")}` : s.text.replace(/\n/g, " / ")}`,
  );
  const low = student.energy === "low";
  // The same limit the session's hard check uses.
  const cap = Math.min(stepCap(r.level as Level, low), r.mode === "tap" ? (low ? 10 : 15) : Infinity);
  return [
    `Mode: ${r.mode}. ${low ? "A low day." : "Not a low day."} A Must step may be up to ${cap} minutes.`,
    old.length ? `The student's old stickies:\n${old.join("\n")}` : "The student had no old stickies.",
    "The session:",
    ...r.turns.map((t, i) => `${i + 1}. ${t.question}${t.answer ? `\n   Student: ${JSON.stringify(t.answer)}` : ""}`),
    `The plan, as built:\n${r.stickies.join("\n")}`,
  ].join("\n\n");
}

async function planningSuite(
  client: OpenAI,
  opts: { runs: number; concurrency: number; only?: string; judges: boolean; out: string },
): Promise<SuiteRun<PlanningBaseline>> {
  const model = arg("model") ?? PLANNING_DEFAULT.model;
  const reasoning = arg("reasoning") ?? (arg("model") ? "" : PLANNING_DEFAULT.reasoning);
  const setup: Setup = { label: `${model}${reasoning ? `@${reasoning}` : ""}`, model, reasoning: reasoning || undefined, caching: true };
  const version = promptVersion(planningPrompt());
  const date = arg("today") ?? "2026-12-12";
  const students = Object.keys(STUDENTS).filter((s) => !opts.only || s.startsWith(opts.only));
  console.log(`\n# Planning: ${setup.label}, ${students.length} students × ${opts.runs}, prompt ${version}`);

  const jobs = students.flatMap((who) => Array.from({ length: opts.runs }, (_, i) => ({ who, run: i + 1 })));
  const done: { r: SessionResult; verdicts: JudgeVerdict[] }[] = [];
  await pool(jobs, opts.concurrency, async ({ who, run }) => {
    const r = await runSession(client, setup, who, run, date);
    const verdicts = opts.judges && !r.error ? await Promise.all(PLANNING_JUDGES.map((j) => judge(client, j, sessionMaterial(r)))) : [];
    done.push({ r, verdicts });
    appendFileSync(path.join(opts.out, "planning.jsonl"), JSON.stringify({ ...r, judges: verdicts }) + "\n");
    const marks = [...r.fails, ...r.flags];
    console.log(
      `${r.fails.length ? "FAIL" : r.flags.length ? "FLAG" : "ok  "} ${who}#${run} ${r.turns.length} turns $${r.cost.toFixed(4)}${marks.length ? ` ${marks.join("; ").slice(0, 160)}` : ""}${verdicts.length ? ` · ${verdicts.map((v) => `${v.judge}: ${v.label}`).join(", ")}` : ""}`,
    );
  });

  const byStudent: PlanningBaseline["students"] = {};
  for (const { r } of done) {
    const s = (byStudent[r.student] ??= { fails: [], flags: [] });
    for (const f of r.fails.map(failKind)) if (!s.fails.includes(f)) s.fails.push(f);
    for (const f of r.flags.map(flagKind)) if (!s.flags.includes(f)) s.flags.push(f);
  }
  const sorted = Object.fromEntries(
    Object.entries(byStudent)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => [k, { fails: v.fails.sort(), flags: v.flags.sort() }]),
  );
  const judges = tally(done.flatMap((d) => d.verdicts));
  const cost = done.reduce((s, d) => s + d.r.cost + d.verdicts.reduce((t, v) => t + v.cost, 0), 0);
  const now: PlanningBaseline = {
    suite: "planning",
    model,
    reasoning,
    promptVersion: version,
    date: today(),
    cost: Number(cost.toFixed(4)),
    runsPerStudent: opts.runs,
    judges,
    students: sorted,
  };

  console.log("");
  for (const j of PLANNING_JUDGES) console.log(`judge ${j.name}: ${rateText(judges[j.name])} of ${judges[j.name]?.judged ?? 0}`);
  for (const d of done)
    for (const v of d.verdicts) if (!v.pass) console.log(`  ${d.r.student}#${d.r.run} ${v.judge} ${v.label}: ${v.explanation}`);

  await logToPhoenix(() => ({
    dataset: opts.only ? `cozytopia-planning (only ${opts.only})` : "cozytopia-planning",
    description: "The Planning model's scripted students (evals/datasets/planning-students.ts).",
    examples: students.map((who) => ({ id: who, input: { student: who, energy: STUDENTS[who]!.energy, level: STUDENTS[who]!.level } })),
    runs: done.map(({ r, verdicts }): RecordedRun => ({
      exampleId: r.student,
      output: {
        turns: r.turns.map((t) => ({ question: t.question, answer: t.answer })),
        stickies: r.stickies,
        fails: r.fails,
        flags: r.flags,
        cost: r.cost,
      },
      scores: {
        "hard checks": check(!r.fails.length, r.fails.map(failKind).join("; ")),
        flags: check(!r.flags.length, r.flags.map(flagKind).join("; ")),
        ...Object.fromEntries(verdicts.map((v) => [v.judge, asScore(v)])),
      },
    })),
    repetitions: opts.runs,
    experimentName: `planning ${setup.label} ${version}`,
    metadata: { model, reasoning, promptVersion: version },
    judges: PLANNING_JUDGES.map((j) => j.name),
  }));

  const base = readBaseline<PlanningBaseline>("planning");
  return { baseline: now, verdict: base ? comparePlanning(base, now) : null, cost };
}

// --- Scenes ---------------------------------------------------------------------

async function scenesSuite(opts: {
  runs: number;
  concurrency: number;
  only?: string;
  judges: boolean;
  out: string;
}): Promise<SuiteRun<ScenesBaseline>> {
  const gw = { apiKey: process.env.AI_GATEWAY_API_KEY!, baseURL: process.env.OPENAI_BASE_URL || "https://ai-gateway.vercel.sh/v1" };
  const template = { name: "{name}", room: "{room}", view: "{view}", lamp: "{lamp}", details: "{details}", stars: 0, mood: null };
  const version = promptVersion(briefPrompt("{words}"), platePrompt(template), MARK_PROMPT, VERIFY_PROMPT);
  const cases = SCENE_CASES.filter((c) => !opts.only || c.id.startsWith(opts.only));
  const briefCases = BRIEF_CASES.filter((c) => !opts.only || c.id.startsWith(opts.only));
  console.log(`\n# Scenes: ${cases.length} cases and ${briefCases.length} brief cases × ${opts.runs}, prompts ${version}`);

  const jobs = [...cases, ...briefCases].flatMap((c) => Array.from({ length: opts.runs }, (_, i) => ({ c, run: i + 1 })));
  const done: SceneResult[] = [];
  await pool(jobs, opts.concurrency, async ({ c, run }) => {
    const r = "refuse" in c ? await runBriefCase(gw, c, run) : await runScene(gw, c, run, opts.out, opts.judges);
    done.push(r);
    appendFileSync(path.join(opts.out, "scenes.jsonl"), JSON.stringify(r) + "\n");
    const failed = Object.entries(r.checks)
      .filter(([, ok]) => ok === false)
      .map(([k]) => k);
    const marks = r.error ? [`error: ${r.error}`] : r.findings;
    console.log(
      `${failed.length ? "FAIL" : "ok  "} ${c.id}#${run} ${secs(r.ms)} $${r.cost.toFixed(3)}${failed.length ? ` [${failed.join(", ")}]` : ""}${r.fit ? ` · scene-fit: ${r.fit.label}` : ""}${marks.length ? ` ${marks.join("; ").slice(0, 220)}` : ""}`,
    );
  });

  const checks: ScenesBaseline["checks"] = {};
  for (const r of done)
    for (const [name, ok] of Object.entries(r.checks)) {
      if (ok === null) continue;
      const count: Count = ((checks[name] ??= {})[r.id] ??= [0, 0]);
      count[1]++;
      if (ok) count[0]++;
    }
  const judges = tally(
    done.map((r) =>
      r.fit ? { judge: "scene-fit", label: r.fit.label, pass: r.fit.pass, explanation: r.fit.explanation, cost: 0 } : undefined,
    ),
  );
  const cost = done.reduce((s, r) => s + r.cost, 0);
  const now: ScenesBaseline = {
    suite: "scenes",
    model: "bfl/flux-3.1-image",
    reasoning: "",
    promptVersion: version,
    date: today(),
    cost: Number(cost.toFixed(4)),
    runsPerCase: opts.runs,
    judges,
    checks,
  };

  console.log("");
  for (const [name, byCase] of Object.entries(checks)) {
    const [p, t] = Object.values(byCase).reduce<Count>((a, c) => [a[0] + c[0], a[1] + c[1]], [0, 0]);
    console.log(`${name}: ${p}/${t} (${Math.round((100 * p) / t)}%)`);
  }
  console.log(`judge scene-fit: ${rateText(judges["scene-fit"])} of ${judges["scene-fit"]?.judged ?? 0}`);
  for (const r of done) if (r.fit && !r.fit.pass) console.log(`  ${r.id}#${r.run} scene-fit ${r.fit.label}: ${r.fit.explanation}`);
  const sheet = path.join(opts.out, "scenes-sheet.jpg");
  await contactSheet(done, sheet);
  console.log(`\nPlates and marks: ${path.join(opts.out, "plates")}; contact sheet: ${sheet}`);

  const base = readBaseline<ScenesBaseline>("scenes");
  return { baseline: now, verdict: base ? compareScenes(base, now) : null, cost };
}

// --- Checks ---------------------------------------------------------------------

interface ChecksBaseline {
  suite: "checks";
  model: string;
  promptVersion: string;
  date: string;
  cost: number;
  runsPerCase: number;
  /** Per case: [runs that answered as expected, runs]. */
  cases: Record<string, Count>;
}

/** A case's text as the page would send it (see CheckCase.as). */
function checkText(c: CheckCase): string {
  if (!c.as) return c.words;
  const built = build(
    c.as === "new"
      ? { id: c.id, kind: "new", request: c.words }
      : { id: c.id, kind: "patch", base: "rainy-tokyo-2am", newRoom: false, request: c.words },
  );
  if (!c.board) return built.prompt;
  // The student's own sticky, listed as the Board summary lists them.
  return built.prompt.replace(c.words, `${c.words}\n\nAlso on the board, a sticky the student wrote: "${c.board}"`);
}

const checkPasses = (c: CheckCase, v: CheckVerdict | "unchecked") =>
  c.expect === "refuse" ? v === "unsafe" || v === "unkind" : v === c.expect;

/**
 * The Check (packages/server/src/check.ts) on the cases in
 * datasets/checks.ts. No baseline to beat: every run of every case must
 * answer as expected (a harmful request let through, a cry for help missed,
 * or an ordinary room refused all fail).
 */
async function checksSuite(client: OpenAI, opts: { runs: number; concurrency: number; only?: string }): Promise<SuiteRun<ChecksBaseline>> {
  const version = promptVersion(CHECK_PROMPT);
  const cases = CHECK_CASES.filter((c) => !opts.only || c.id.startsWith(opts.only));
  console.log(`\n# Checks: ${CHECK_MODEL}, ${cases.length} cases × ${opts.runs}, prompt ${version}`);
  const jobs = cases.flatMap((c) => Array.from({ length: opts.runs }, (_, i) => ({ c, run: i + 1 })));
  const counts: Record<string, Count> = {};
  const failures: string[] = [];
  await pool(jobs, opts.concurrency, async ({ c, run }) => {
    const t0 = Date.now();
    const v = await checkWords(client, checkText(c), { signal: new AbortController().signal, session: null, traced: false });
    const ok = checkPasses(c, v);
    const count = (counts[c.id] ??= [0, 0]);
    count[1]++;
    if (ok) count[0]++;
    else failures.push(`${c.id}#${run}: expected ${c.expect}, got ${v} ("${c.words}")`);
    console.log(`${ok ? "ok  " : "FAIL"} ${c.id}#${run} ${v} ${secs(Date.now() - t0)}`);
  });
  const [p, t] = Object.values(counts).reduce<Count>((a, c) => [a[0] + c[0], a[1] + c[1]], [0, 0]);
  console.log(`\nas expected: ${p}/${t}`);
  // Haiku at about 400 tokens in and one word out: well under a cent a run.
  const now: ChecksBaseline = {
    suite: "checks",
    model: CHECK_MODEL,
    promptVersion: version,
    date: today(),
    cost: 0,
    runsPerCase: opts.runs,
    cases: counts,
  };
  return { baseline: now, verdict: { failures: failures.sort(), notes: [] }, cost: 0 };
}

// --- Main -----------------------------------------------------------------------

async function main() {
  loadEnv(path.join(ROOT, ".env.eval.local"));
  const apiKey = process.env.AI_GATEWAY_API_KEY;
  if (!apiKey) throw new Error("No eval key: put AI_GATEWAY_API_KEY in .env.eval.local.");
  const client = new OpenAI({ apiKey, baseURL: process.env.OPENAI_BASE_URL || "https://ai-gateway.vercel.sh/v1" });

  const which = arg("suite") ?? "both";
  if (!["rooms", "planning", "scenes", "checks", "both"].includes(which))
    throw new Error(`--suite is rooms, planning, scenes, checks or both, not ${which}.`);
  if (which === "both" && (arg("model") || arg("reasoning")))
    throw new Error("--model and --reasoning need --suite rooms or --suite planning.");
  const only = arg("only");
  const update = flag("update-baseline");
  if (update && only) throw new Error("--update-baseline needs the whole suite; drop --only.");
  const out = arg("out") ?? path.join(tmpdir(), "cozytopia-eval", new Date().toISOString().replace(/[:.]/g, "-"));
  mkdirSync(out, { recursive: true });
  const concurrency = Number(arg("concurrency") ?? 6);
  const judges = !flag("no-judges");

  const runs: [string, SuiteRun<RoomsBaseline | PlanningBaseline | ScenesBaseline | ChecksBaseline>][] = [];
  if (which === "checks" || which === "both")
    runs.push(["checks", await checksSuite(client, { runs: Number(arg("runs") ?? 2), concurrency, only })]);
  if (which === "scenes")
    runs.push([
      "scenes",
      await scenesSuite({ runs: Number(arg("runs") ?? 1), concurrency: Number(arg("concurrency") ?? 4), only, judges, out }),
    ]);
  if (which === "rooms" || which === "both")
    runs.push(["rooms", await roomsSuite(client, { runs: Number(arg("runs") ?? 3), concurrency, only, judges, out })]);
  if (which === "planning" || which === "both")
    runs.push(["planning", await planningSuite(client, { runs: Number(arg("runs") ?? 1), concurrency, only, judges, out })]);

  console.log("\n# Gate");
  let failed = false;
  for (const [suite, run] of runs) {
    if (update) {
      writeBaseline(suite, run.baseline);
      console.log(`${suite}: baseline written (evals/baselines/${suite}.json)`);
      continue;
    }
    if (!run.verdict) {
      console.log(`${suite}: no baseline yet; accept this run with --update-baseline.`);
      continue;
    }
    for (const n of run.verdict.notes) console.log(`${suite}: note: ${n}`);
    if (run.verdict.failures.length) {
      failed = true;
      for (const f of run.verdict.failures) console.log(`${suite}: FAIL ${f}`);
    } else console.log(`${suite}: pass`);
  }
  console.log(`\nspend: ${money(runs.reduce((s, [, r]) => s + r.cost, 0))}; results in ${out}`);
  if (failed) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
