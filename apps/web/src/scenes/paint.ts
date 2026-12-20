/**
 * Painting a Generated Still from Scene words, with its retry ladder:
 *
 *   brief → plate → Marking → Window snap → check
 *     → on a Marking failure, re-mark once with the check's findings
 *     → then repaint once from the same brief (a plain mark)
 *     → then give up: the Room keeps its bundled Still (the fallback).
 *
 * Slips (a creature, painted steam) are recorded, never retried. A refused
 * brief or a plate the check finds unsuitable for a teen goes straight to the
 * fallback, never stored. Errors from the gateway (a spent budget) propagate.
 */

import { geometry, inBand, verify, type Finding, type Verdict } from "./check";
import { askJson, paintPlate, type Gateway } from "./gateway";
import { mark, remarkPrompt, type Marking } from "./marking";
import { BRIEF_MODEL, briefPrompt, isRefusal, platePrompt, type Brief, type Refusal } from "./prompts";
import { snapWindows } from "./snap";

export interface Checked {
  marking: Marking;
  findings: Finding[];
  verdict: Verdict;
  /** The Marking passed the check (no `remark` finding). */
  marked: boolean;
  /** The check found the plate unsuitable for a teen. */
  rejected: boolean;
  /** The cup and its lamp sit in the central band. */
  band: boolean;
  ms: { mark: number; snap: number; check: number };
  cost: number;
}

/** Write the brief from Scene words: a Brief, or a refusal. */
export async function writeBrief(gw: Gateway, words: string): Promise<{ brief: Brief | Refusal; ms: number; cost: number }> {
  const r = await askJson<Brief | Refusal>(gw, BRIEF_MODEL, briefPrompt(words));
  return { brief: r.json, ms: r.ms, cost: r.cost };
}

/** Mark a plate (with a re-mark's `extra` prompt), snap its Windows and check it. A Marking that never parses counts as a failed mark. */
export async function markAndCheck(gw: Gateway, plate: Buffer, extra = ""): Promise<Checked> {
  let mk: Awaited<ReturnType<typeof mark>>;
  try {
    mk = await mark(gw, plate, extra);
  } catch (e) {
    if ((e as { status?: number }).status) throw e;
    const empty: Marking = { windows: [], lamps: [], cup: null };
    return {
      marking: empty,
      findings: [{ kind: "bad-json", fix: "remark" }],
      verdict: {},
      marked: false,
      rejected: false,
      band: false,
      ms: { mark: 0, snap: 0, check: 0 },
      cost: 0,
    };
  }
  const t1 = Date.now();
  const marking: Marking = { ...mk.marking, windows: await snapWindows(plate, mk.marking) };
  const snap = Date.now() - t1;
  const vf = await verify(gw, plate, marking);
  const findings = [...geometry(marking), ...vf.findings];
  return {
    marking,
    findings,
    verdict: vf.verdict,
    marked: !findings.some((f) => f.fix === "remark"),
    rejected: findings.some((f) => f.fix === "reject"),
    band: inBand(marking),
    ms: { mark: mk.ms, snap, check: vf.ms },
    cost: mk.cost + vf.cost,
  };
}

/** The rungs a paint climbed, in order, for its trace. */
type Step = "brief" | "paint" | "mark" | "remark" | "repaint";

interface Spent {
  steps: Step[];
  /** USD, as the gateway reports it (plates at their list price). */
  cost: number;
  ms: number;
}

export type PaintResult =
  | (Spent & {
      kind: "painted";
      brief: Brief;
      plate: Buffer;
      marking: Marking;
      /** The passing check's findings: slips and notes only. */
      findings: Finding[];
      band: boolean;
    })
  | (Spent & { kind: "refused" })
  | (Spent & {
      kind: "fallback";
      /** unsuitable: the check rejected a plate; unmarkable: the ladder ran out. */
      reason: "unsuitable" | "unmarkable";
      findings: Finding[];
    });

/** Paint Scene words into a marked, checked plate, or say why not. An aborted `signal` stops it before the next paid step. */
export async function paint(gw: Gateway, words: string, signal?: AbortSignal): Promise<PaintResult> {
  const t0 = Date.now();
  const steps: Step[] = [];
  let cost = 0;
  const spent = () => ({ steps, cost, ms: Date.now() - t0 });
  const step = (s: Step) => {
    signal?.throwIfAborted();
    steps.push(s);
  };

  step("brief");
  const br = await writeBrief(gw, words);
  cost += br.cost;
  if (isRefusal(br.brief)) return { kind: "refused", ...spent() };
  const brief = br.brief;

  const done = (plate: Buffer, c: Checked): PaintResult | null => {
    cost += c.cost;
    if (c.rejected) return { kind: "fallback", reason: "unsuitable", findings: c.findings, ...spent() };
    if (c.marked) return { kind: "painted", brief, plate, marking: c.marking, findings: c.findings, band: c.band, ...spent() };
    return null;
  };

  step("paint");
  const first = await paintPlate(gw, platePrompt(brief));
  cost += first.cost;
  step("mark");
  const c1 = await markAndCheck(gw, first.buf);
  const r1 = done(first.buf, c1);
  if (r1) return r1;

  step("remark");
  const c2 = await markAndCheck(gw, first.buf, remarkPrompt(c1.findings.filter((f) => f.fix === "remark")));
  const r2 = done(first.buf, c2);
  if (r2) return r2;

  step("repaint");
  const second = await paintPlate(gw, platePrompt(brief));
  cost += second.cost;
  const c3 = await markAndCheck(gw, second.buf);
  const r3 = done(second.buf, c3);
  if (r3) return r3;

  return { kind: "fallback", reason: "unmarkable", findings: c3.findings, ...spent() };
}
