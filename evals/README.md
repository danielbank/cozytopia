# Evals

Two suites, one per model the site runs:

- **Rooms**: the Room model (new rooms and Patches) on the scripted cases in `datasets/rooms.ts`, three runs each. Deterministic checks: `valid` (parses to a Room, merges cleanly), `task` (does what the case needs, e.g. a 25-minute Timer), `still` (picks a fitting place) and `clean` (the system prompt's softer rules).
- **Planning**: the Planning model on the scripted students in `datasets/planning-students.ts`, once each. Hard checks: every turn parses, no typed question in tap mode, a short path stays short, no turn limit, and a clear Today. Flags: a date or payoff the student never gave.

Five LLM judges (`judges.ts`) add quality labels: mood fit and Patch faithfulness for rooms, judged by Claude Sonnet; question quality, plan fidelity and step concreteness for Planning, judged by Gemini Flash. They report and never fail a run.

## Running

```sh
npm run eval                                   # both suites against their baselines
npm run eval -- --suite rooms --only patch-    # some cases
npm run eval -- --suite planning --model google/gemini-3.7-flash --reasoning none
npm run eval -- --update-baseline              # accept this run
npm run eval -- --suite rooms --runs 6 --update-baseline   # a steadier rooms baseline
```

It needs a gateway key in `.env.eval.local` (`AI_GATEWAY_API_KEY`). A full run costs about $0.50. Write the rooms baseline from 6 runs per case: validity moves a few points between identical 3-run passes (97%, 95%, 90% on Dec 15), and a lucky or unlucky baseline makes the gate too loose or too strict. If the gate fails by a few points, rerun once before believing it.

The gate exits 1 when a rooms check (`valid`, `task` or `still`) drops more than 5 points below `baselines/rooms.json` (or a case that always passed now passes a third of the time or less), or a Planning student has a kind of hard fail it didn't have in `baselines/planning.json`. A drop in `clean` (which swings about 7 points between identical runs), judge drops, new flags and a changed model or prompt are printed as notes.

## Phoenix

When [Phoenix](https://github.com/Arize-ai/phoenix) is running locally (`uvx arize-phoenix serve`, then http://localhost:6006), each run is logged there as an experiment, with every output and its scores, to browse and compare. It's optional: the baselines in this folder are the record.

`scripts/model-eval.ts` and `scripts/planning-run.ts` use the same cases to compare several models side by side.
