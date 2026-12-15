/**
 * The first pass of painting a scene: brief → plate → Marking → Window snap →
 * check. Retries (re-mark, repaint, the bundled fallback) sit around this.
 */

import { geometry, inBand, verify, type Finding, type Verdict } from "./check";
import { askJson, paintPlate, type Gateway } from "./gateway";
import { mark, type Marking } from "./marking";
import { BRIEF_MODEL, briefPrompt, platePrompt, type Brief } from "./prompts";
import { snapWindows } from "./snap";

export interface FirstPass {
  brief: Brief;
  plate: Buffer;
  marking: Marking;
  findings: Finding[];
  verdict: Verdict;
  /** The Marking passed the check (no `remark` finding). */
  marked: boolean;
  /** The cup and its lamp sit in the central band. */
  band: boolean;
  ms: { brief: number; paint: number; mark: number; snap: number; check: number; total: number };
  cost: number;
}

export async function firstPass(gw: Gateway, words: string): Promise<FirstPass> {
  const t0 = Date.now();
  const br = await askJson<Brief>(gw, BRIEF_MODEL, briefPrompt(words));
  const pt = await paintPlate(gw, platePrompt(br.json));
  const mk = await mark(gw, pt.buf);
  const t1 = Date.now();
  const marking: Marking = { ...mk.marking, windows: await snapWindows(pt.buf, mk.marking) };
  const snapMs = Date.now() - t1;
  const vf = await verify(gw, pt.buf, marking);
  const findings = [...geometry(marking), ...vf.findings];
  return {
    brief: br.json,
    plate: pt.buf,
    marking,
    findings,
    verdict: vf.verdict,
    marked: !findings.some((f) => f.fix === "remark"),
    band: inBand(marking),
    ms: { brief: br.ms, paint: pt.ms, mark: mk.ms, snap: snapMs, check: vf.ms, total: Date.now() - t0 },
    cost: br.cost + pt.cost + mk.cost + vf.cost,
  };
}
