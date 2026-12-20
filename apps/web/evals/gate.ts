/**
 * Baselines and the regression gate. A baseline is the committed record of a
 * suite's last accepted run (evals/baselines/*.json): pass counts per case for
 * each deterministic check, judge pass rates, and the model and prompt version
 * it ran on. No outputs. A run is compared with it; only deterministic checks
 * can fail the gate, judges are reported.
 */

/** [passed, total] */
export type Count = [number, number];

export interface JudgeRate {
  passed: number;
  judged: number;
}

interface BaselineBase {
  model: string;
  reasoning: string;
  promptVersion: string;
  date: string;
  /** USD for the run that set it, judges included. */
  cost: number;
  judges: Record<string, JudgeRate>;
}

export interface RoomsBaseline extends BaselineBase {
  suite: "rooms";
  runsPerCase: number;
  /** check → case id → [passed, total] */
  checks: Record<string, Record<string, Count>>;
}

export interface ScenesBaseline extends BaselineBase {
  suite: "scenes";
  runsPerCase: number;
  /** check → case id → [passed, total] */
  checks: Record<string, Record<string, Count>>;
}

export interface PlanningBaseline extends BaselineBase {
  suite: "planning";
  runsPerStudent: number;
  /** student → the kinds of hard fail and flag its sessions had */
  students: Record<string, { fails: string[]; flags: string[] }>;
}

export interface Verdict {
  /** Reasons the gate fails; empty when it passes. */
  failures: string[];
  /** Worth reading, never failing: judge drops, new flags, a changed model or prompt. */
  notes: string[];
}

/** Rooms fail when a check drops by more than this many points. */
const ROOM_DROP_POINTS = 5;

/**
 * Room checks that are reported, never gated: `clean` (the system prompt's
 * softer rules) swings about 7 points between identical runs, more than the
 * gate allows.
 */
const REPORT_ONLY_CHECKS: readonly string[] = ["clean"];

/**
 * Scenes fail when `marked` or `slip-free` drops by more than this: with ~20
 * plates a run, one plate is 5 points, and identical runs differ by a plate
 * or two.
 */
const SCENE_DROP_POINTS = 10;
/** Scene checks that are reported, never gated: they're being tuned, not held. */
const SCENE_REPORT_ONLY: readonly string[] = ["band", "animal"];

const pct = (c: Count) => (c[1] ? (100 * c[0]) / c[1] : NaN);
const sum = (cs: Count[]): Count => cs.reduce<Count>((a, c) => [a[0] + c[0], a[1] + c[1]], [0, 0]);

/** A judge's pass rate, as a whole percentage, or "n/a". */
export const rateText = (r: JudgeRate | undefined) => (r && r.judged ? `${Math.round((100 * r.passed) / r.judged)}%` : "n/a");

function judgeNotes(base: Record<string, JudgeRate>, now: Record<string, JudgeRate>): string[] {
  const out: string[] = [];
  for (const [name, r] of Object.entries(now)) {
    const b = base[name];
    if (!b?.judged || !r.judged) continue;
    const drop = (100 * b.passed) / b.judged - (100 * r.passed) / r.judged;
    if (drop > ROOM_DROP_POINTS) out.push(`judge ${name}: ${rateText(r)} (baseline ${rateText(b)})`);
  }
  return out;
}

function setupNotes(base: BaselineBase, now: Pick<BaselineBase, "model" | "reasoning" | "promptVersion">): string[] {
  const out: string[] = [];
  if (base.model !== now.model || base.reasoning !== now.reasoning)
    out.push(
      `model ${now.model}${now.reasoning ? `@${now.reasoning}` : ""} (baseline ${base.model}${base.reasoning ? `@${base.reasoning}` : ""})`,
    );
  if (base.promptVersion.split("-").pop() !== now.promptVersion.split("-").pop())
    out.push(`system prompt changed (${now.promptVersion}, baseline ${base.promptVersion})`);
  return out;
}

/**
 * Rooms: a gated check (all but REPORT_ONLY_CHECKS) whose pass rate (over the cases both runs share) drops more
 * than ROOM_DROP_POINTS below baseline fails, and so does a case that always
 * passed a check (at least 3 of 3) and now passes a third of the time or less.
 */
export function compareRooms(base: RoomsBaseline, now: RoomsBaseline): Verdict {
  return compareChecks(base, now, ROOM_DROP_POINTS, REPORT_ONLY_CHECKS);
}

/** Scenes: as Rooms, with SCENE_DROP_POINTS and SCENE_REPORT_ONLY. */
export function compareScenes(base: ScenesBaseline, now: ScenesBaseline): Verdict {
  return compareChecks(base, now, SCENE_DROP_POINTS, SCENE_REPORT_ONLY);
}

function compareChecks(
  base: RoomsBaseline | ScenesBaseline,
  now: RoomsBaseline | ScenesBaseline,
  dropPoints: number,
  reportOnlyChecks: readonly string[],
): Verdict {
  const failures: string[] = [];
  const checkNotes: string[] = [];
  for (const [check, cases] of Object.entries(now.checks)) {
    const was = base.checks[check];
    if (!was) continue;
    const shared = Object.keys(cases).filter((id) => was[id]);
    if (!shared.length) continue;
    const before = sum(shared.map((id) => was[id]!));
    const after = sum(shared.map((id) => cases[id]!));
    const drop = pct(before) - pct(after);
    const reportOnly = reportOnlyChecks.includes(check);
    if (drop > dropPoints)
      (reportOnly ? checkNotes : failures).push(
        `${check}: ${Math.round(pct(after))}% (baseline ${Math.round(pct(before))}%, −${Math.round(drop)} pts)`,
      );
    if (reportOnly) continue;
    for (const id of shared) {
      const [bp, bt] = was[id]!;
      const [p, t] = cases[id]!;
      if (bt >= 3 && bp === bt && t > 0 && p <= t / 3) failures.push(`${check} ${id}: ${p}/${t} (baseline ${bp}/${bt})`);
    }
  }
  return { failures, notes: [...setupNotes(base, now), ...checkNotes, ...judgeNotes(base.judges, now.judges)] };
}

/** Planning: any kind of hard fail a student didn't have in the baseline fails; new flags are notes. */
export function comparePlanning(base: PlanningBaseline, now: PlanningBaseline): Verdict {
  const failures: string[] = [];
  const notes = setupNotes(base, now);
  for (const [who, r] of Object.entries(now.students)) {
    const was = base.students[who];
    if (!was) continue;
    for (const f of r.fails) if (!was.fails.includes(f)) failures.push(`${who}: ${f}`);
    for (const f of r.flags) if (!was.flags.includes(f)) notes.push(`${who}: new flag ${f}`);
  }
  return { failures, notes: [...notes, ...judgeNotes(base.judges, now.judges)] };
}

/** A Planning hard fail's kind, without the counts that vary run to run. */
export function failKind(fail: string): string {
  if (fail.startsWith("error:")) return "error";
  if (/didn't parse/.test(fail)) return "a turn didn't parse";
  if (/^AskText in tap mode/.test(fail)) return "AskText in tap mode";
  if (/^short path asked/.test(fail)) return "short path ran long";
  if (fail === "hit the turn limit" || /^\d+ turns$/.test(fail)) return "too many turns";
  if (/^Today has|^a Must outside|^no tomorrow step/.test(fail)) return "Today not clear";
  return fail;
}

export { flagKind } from "@cozytopia/room/planning/flags";
