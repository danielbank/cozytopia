# Evals

The suites, one per model the site runs:

- **Rooms**: the Room model (new rooms and Patches) on the scripted cases in `datasets/rooms.ts`, three runs each. Deterministic checks: `valid` (parses to a Room, merges cleanly), `task` (does what the case needs, e.g. a 25-minute Timer), `still` (picks a fitting place) and `clean` (the system prompt's softer rules).
- **Planning**: the Planning model on the scripted students in `datasets/planning-students.ts`, once each. Hard checks: every turn parses, no typed question in tap mode, a short path stays short, no turn limit, and a clear Today. Flags: a date or payoff the student never gave.

- **Scenes**: the scene pipeline's first pass (`src/scenes/`: brief → FLUX plate → Marking → Window snap → check) on the scenes in `datasets/scenes.ts`, twice each. Checks, all from the pipeline's own check: `marked` (the Marking passed on the first mark), `slip-free` (no painted steam, no creature the student didn't ask for), `animal` (a requested animal is there), `band` (the cup and its lamp sit in the middle 40%, so an upright phone shows both), `suitable` (the check didn't find the plate unfit for a teen) and `refusal` (the brief refuses only unsuitable words). The brief cases in `datasets/scenes.ts` (unsuitable words, and edgy ones that are fine) run the brief only and are never painted. A `scene-fit` judge (Sonnet, looking at the plate) asks whether it still reads as what the student asked for. Not part of the default run: it costs about $1.60. Each plate, with its marks drawn on, and a contact sheet are written to the run's output directory: look at them.

- **Checks**: the Check (`src/app/api/generate/check.ts`, Claude Haiku), which reads everything a request sends the model (the request, the Board, a Patch's program, every Planning turn) and answers ok, care, unsafe or unkind, on the cases in `datasets/checks.ts`, twice each. Most cases are ordinary or edgy-but-fine rooms that must stay ok, some sent whole as the page builds them; the rest must be refused (including harm hidden on the Board, and text that tells the check what to answer), and a cry for help must be `care`. Every run must answer as expected, so there's no baseline to beat. It costs well under a cent, so it's in the default run.

Five LLM judges (`judges.ts`) add quality labels: mood fit and Patch faithfulness for rooms, judged by Claude Sonnet; question quality, plan fidelity and step concreteness for Planning, judged by Gemini Flash. They report and never fail a run.

## Running

```sh
npm run eval                                   # both suites against their baselines
npm run eval -- --suite rooms --only patch-    # some cases
npm run eval -- --suite planning --model google/gemini-3.7-flash --reasoning none
npm run eval -- --suite scenes --runs 2       # the scene suite (~$1.60)
npm run eval -- --suite checks                 # the Check alone
npm run eval -- --update-baseline              # accept this run
npm run eval -- --suite rooms --runs 6 --update-baseline   # a steadier rooms baseline
```

It needs a gateway key in `.env.eval.local` (`AI_GATEWAY_API_KEY`). A full run costs about $0.50. Write the rooms baseline from 6 runs per case: validity moves a few points between identical 3-run passes (97%, 95%, 90% on Dec 15), and a lucky or unlucky baseline makes the gate too loose or too strict. If the gate fails by a few points, rerun once before believing it.

The gate exits 1 when a rooms check (`valid`, `task` or `still`) drops more than 5 points below `baselines/rooms.json` (or a case that always passed now passes a third of the time or less), or a Planning student has a kind of hard fail it didn't have in `baselines/planning.json`. Scenes fail when `marked`, `slip-free`, `suitable` or `refusal` drops more than 10 points (one plate is 2.5 points at 2 runs); `band`, `animal` and the judge are notes. A drop in `clean` (which swings about 7 points between identical runs), judge drops, new flags and a changed model or prompt are printed as notes.

## Phoenix

When [Phoenix](https://github.com/Arize-ai/phoenix) is running locally (`uvx arize-phoenix serve`, then http://localhost:6006), each run is logged there as an experiment, with every output and its scores, to browse and compare. It's optional: the baselines in this folder are the record.

`scripts/model-eval.ts` and `scripts/planning-run.ts` use the same cases to compare several models side by side.
