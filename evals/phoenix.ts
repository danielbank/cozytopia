/**
 * Logging a finished suite run to local Phoenix, to browse outputs and
 * compare experiments. The suite scores everything itself and the committed
 * baseline is the source of truth, so Phoenix is only a viewer: when it isn't
 * running, the suite prints a note and carries on.
 *
 * Start it with `uvx arize-phoenix serve` (or `docker run -p 6006:6006
 * arizephoenix/phoenix`); PHOENIX_HOST points elsewhere. All Phoenix calls
 * live here.
 */

import { createDataset } from "@arizeai/phoenix-client/datasets";
import { asExperimentEvaluator, runExperiment } from "@arizeai/phoenix-client/experiments";

export interface Score {
  label: string;
  /** 1 pass, 0 fail, null when the score doesn't apply to this run. */
  score: number | null;
  explanation?: string;
}

/** One run of one example, already scored. */
export interface RecordedRun {
  exampleId: string;
  output: Record<string, unknown>;
  scores: Record<string, Score>;
}

export interface Recording {
  /** The dataset's name in Phoenix; examples are upserted by it. */
  dataset: string;
  description: string;
  examples: { id: string; input: Record<string, unknown> }[];
  runs: RecordedRun[];
  repetitions: number;
  experimentName: string;
  metadata: Record<string, unknown>;
  /** Score names that come from LLM judges (the rest are code checks). */
  judges: readonly string[];
}

export const phoenixBaseUrl = () => (process.env.PHOENIX_HOST || "http://localhost:6006").replace(/\/$/, "");

const quiet = { info() {}, warn() {}, log() {}, debug() {}, table() {}, error: (m: string) => console.error(`[phoenix] ${m}`) };

/** Whether Phoenix answers, within a second. */
export async function phoenixUp(): Promise<boolean> {
  try {
    const r = await fetch(`${phoenixBaseUrl()}/healthz`, { signal: AbortSignal.timeout(1000) });
    return r.ok;
  } catch {
    return false;
  }
}

/** Records the runs as one Phoenix experiment on the suite's dataset. Returns the experiment's id. */
export async function record(rec: Recording): Promise<string> {
  const { datasetId } = await createDataset({
    name: rec.dataset,
    description: rec.description,
    examples: rec.examples.map((e) => ({ input: { id: e.id, ...e.input } })),
  });
  // The task replays the runs already made, in order, for each example.
  const queues = new Map<string, RecordedRun[]>();
  for (const r of rec.runs) queues.set(r.exampleId, [...(queues.get(r.exampleId) ?? []), r]);
  const names = [...new Set(rec.runs.flatMap((r) => Object.keys(r.scores)))];
  const experiment = await runExperiment({
    experimentName: rec.experimentName,
    experimentMetadata: rec.metadata,
    dataset: { datasetId },
    repetitions: rec.repetitions,
    logger: quiet,
    setGlobalTracerProvider: false,
    task: (example) => {
      const run = queues.get(String(example.input.id))?.shift();
      return run ? { ...run.output, scores: run.scores } : { missing: true };
    },
    evaluators: names.map((name) =>
      asExperimentEvaluator({
        name,
        kind: rec.judges.includes(name) ? "LLM" : "CODE",
        evaluate: ({ output }) => {
          const s = (output as { scores?: Record<string, Score> } | null)?.scores?.[name];
          return s ? { label: s.label, score: s.score, explanation: s.explanation ?? null } : { label: "n/a", score: null };
        },
      }),
    ),
  });
  return experiment.id;
}
