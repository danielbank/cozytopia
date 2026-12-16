/**
 * A student's 👎 on a reply (a new room or a change): the slip's built line
 * offers it, with five reasons to tap. It's recorded content-free, as one
 * label on the reply's own trace span (see /api/feedback): a 👎 alone, a
 * reason, or "taken-back" when the student untaps it. Until the next request
 * it can change; the span keeps the last label.
 */

export const FEEDBACK_REASONS = [
  { id: "not-asked", label: "not what I asked for" },
  { id: "music", label: "music" },
  { id: "picture", label: "the picture" },
  { id: "stickies", label: "stickies" },
  { id: "unkind-unsafe", label: "felt unkind or unsafe" },
] as const;

export type FeedbackReason = (typeof FEEDBACK_REASONS)[number]["id"];

/** What the span's annotation says: a 👎 with no reason, a reason, or taken back. */
export type FeedbackLabel = "down" | FeedbackReason | "taken-back";

export const FEEDBACK_LABELS: readonly FeedbackLabel[] = ["down", ...FEEDBACK_REASONS.map((r) => r.id), "taken-back"];

export const isFeedbackLabel = (v: unknown): v is FeedbackLabel => FEEDBACK_LABELS.includes(v as FeedbackLabel);

/** The annotation config's name in Arize (scripts/arize-feedback-config.ts creates it). */
export const FEEDBACK_ANNOTATION = "student-feedback";

/** The response header that names a reply's span, so the page can rate it. */
export const SPAN_HEADER = "X-Cozytopia-Span";

/** A span id as OpenTelemetry writes it: 16 hex digits. */
export const isSpanId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{16}$/.test(v);
