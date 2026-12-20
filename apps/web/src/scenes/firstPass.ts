/**
 * The first pass of painting a scene: brief → plate → Marking → Window snap →
 * check, with no retries. The eval suite scores it; the server paints through
 * ./paint, whose ladder starts with these same steps.
 */

import { type Finding, type Verdict } from "./check";
import { paintPlate, type Gateway } from "./gateway";
import { type Marking } from "./marking";
import { markAndCheck, writeBrief } from "./paint";
import { isRefusal, platePrompt, type Brief } from "./prompts";

export interface FirstPass {
  refused?: false;
  brief: Brief;
  plate: Buffer;
  marking: Marking;
  findings: Finding[];
  verdict: Verdict;
  /** The Marking passed the check (no `remark` finding). */
  marked: boolean;
  /** The check found the plate unsuitable for a teen. */
  rejected: boolean;
  /** The cup and its lamp sit in the central band. */
  band: boolean;
  ms: { brief: number; paint: number; mark: number; snap: number; check: number; total: number };
  cost: number;
}

/** The brief refused the words: nothing was painted. */
export interface Refused {
  refused: true;
  ms: { brief: number; total: number };
  cost: number;
}

export async function firstPass(gw: Gateway, words: string): Promise<FirstPass | Refused> {
  const t0 = Date.now();
  const br = await writeBrief(gw, words);
  if (isRefusal(br.brief)) return { refused: true, ms: { brief: br.ms, total: Date.now() - t0 }, cost: br.cost };
  const pt = await paintPlate(gw, platePrompt(br.brief));
  const c = await markAndCheck(gw, pt.buf);
  return {
    brief: br.brief,
    plate: pt.buf,
    marking: c.marking,
    findings: c.findings,
    verdict: c.verdict,
    marked: c.marked,
    rejected: c.rejected,
    band: c.band,
    ms: { brief: br.ms, paint: pt.ms, ...c.ms, total: Date.now() - t0 },
    cost: br.cost + pt.cost + c.cost,
  };
}
