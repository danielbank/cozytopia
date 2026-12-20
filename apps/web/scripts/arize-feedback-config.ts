/**
 * Creates the "student-feedback" annotation config in the Arize space, once:
 * a categorical label per 👎 choice (packages/room/src/feedback.ts). /api/feedback
 * writes these labels onto reply spans. Safe to run again: an existing
 * config is left as it is, and its labels are listed so a drift shows.
 *
 *   pnpm exec vite-node --config vitest.config.ts scripts/arize-feedback-config.ts
 *
 * Reads ARIZE_API_KEY and ARIZE_SPACE_ID from .env.local (the environment wins).
 */

import { existsSync, readFileSync } from "node:fs";
import { createCategoricalAnnotationConfig, createClient, listAnnotationConfigs } from "@arizeai/ax-client";
import { FEEDBACK_ANNOTATION, FEEDBACK_LABELS } from "@cozytopia/room/feedback";

for (const file of [".env.local", ".env"]) {
  if (!existsSync(file)) continue;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!.replace(/^(["'])(.*)\1$/, "$2");
  }
}

const space = process.env.ARIZE_SPACE_ID;
if (!space || !process.env.ARIZE_API_KEY) throw new Error("Set ARIZE_SPACE_ID and ARIZE_API_KEY.");
const client = createClient();

const { data } = await listAnnotationConfigs({ client, space });
const existing = data.find((c) => c.name === FEEDBACK_ANNOTATION);
if (existing) {
  const labels = existing.type === "CATEGORICAL" ? existing.values.map((v) => v.label) : [];
  const missing = FEEDBACK_LABELS.filter((l) => !labels.includes(l));
  console.log(`${FEEDBACK_ANNOTATION} exists (${existing.type}): ${labels.join(", ")}`);
  if (missing.length) console.log(`Missing labels: ${missing.join(", ")}. Update it in Arize, or delete it and run this again.`);
} else {
  // Labels only: Arize wants each score unique, and a 👎 rate is a count of labels.
  const values = FEEDBACK_LABELS.map((label) => ({ label }));
  const made = await createCategoricalAnnotationConfig({ client, space, name: FEEDBACK_ANNOTATION, values });
  console.log(`Created ${made.name} (${made.id}): ${FEEDBACK_LABELS.join(", ")}`);
}
