/**
 * Cozytopia's Burn The Chat entry: where to upvote it, when voting closes, and
 * what to say at each point on the way there. The words get more pressing as
 * the deadline nears; once voting has closed they look back on it instead.
 * No components here, so it can be tested against any clock.
 */

import type { PaperColor } from "./paper";

/** Cozytopia's page on the Burn The Chat leaderboard. */
export const ENTRY_URL = "https://www.burnthechat.com/?project=5d9ea924-71d7-4542-bf09-fbde1c0b5786";

/** Voting closes Dec 21, 11:59 PM Pacific (PST, UTC−8). */
export const VOTING_CLOSES = Date.parse("2026-12-22T07:59:00Z");

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export type UpvoteStage = "open" | "days" | "hours" | "final" | "closed";

export interface UpvoteWords {
  stage: UpvoteStage;
  /** The folded tab and the Welcome pad's link. */
  tab: string;
  title: string;
  body: string;
  action: string;
  /** How long is left ("8 days left", "12h left", "2h 14m left"); null once voting has closed. */
  countdown: string | null;
  /** The tab's paper: sky (away from Share's butter and the Tip jar's peach), blush on the last day, sky again once it's over. */
  color: PaperColor;
}

/** "2h 14m", "45m", "under a minute". */
export function timeLeft(ms: number): string {
  if (ms < MINUTE) return "under a minute";
  const h = Math.floor(ms / HOUR);
  const m = Math.floor((ms % HOUR) / MINUTE);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/** What the upvote note says at `now` (ms since the epoch). */
export function upvoteWords(now: number): UpvoteWords {
  const left = VOTING_CLOSES - now;
  const pitch = "Cozytopia is in Burn The Chat, the OpenUI buildathon. If it helped you, an upvote helps it get seen.";
  if (left <= 0)
    return {
      stage: "closed",
      tab: "Burn The Chat",
      title: "Built for Burn The Chat",
      body: "Cozytopia was made for Burn The Chat, the OpenUI buildathon, in December 2026. Voting has closed. Thank you to everyone who upvoted.",
      action: "See the entry",
      countdown: null,
      color: "sky",
    };
  if (left <= 3 * HOUR)
    return {
      stage: "final",
      tab: `Upvote · ${timeLeft(left)} left`,
      title: `Voting closes in ${timeLeft(left)}`,
      body: `Last call. ${pitch}`,
      action: "Upvote it now",
      countdown: `${timeLeft(left)} left`,
      color: "blush",
    };
  if (left <= DAY) {
    const h = Math.ceil(left / HOUR);
    return {
      stage: "hours",
      tab: `Upvote · ${h}h left`,
      title: `${h} hours left to upvote`,
      body: `${pitch} Voting closes Dec 21 at 11:59 PM Pacific.`,
      action: "Upvote Cozytopia",
      countdown: `${h}h left`,
      color: "blush",
    };
  }
  if (left <= 3 * DAY) {
    const d = Math.ceil(left / DAY);
    return {
      stage: "days",
      tab: `Upvote · ${d} days left`,
      title: `${d} days left to upvote`,
      body: `${pitch} Voting closes Dec 21 at 11:59 PM Pacific.`,
      action: "Upvote Cozytopia",
      countdown: `${d} days left`,
      color: "sky",
    };
  }
  return {
    stage: "open",
    tab: "Upvote",
    title: "Like Cozytopia?",
    body: `${pitch} Voting closes Dec 21.`,
    action: "Upvote Cozytopia",
    countdown: `${Math.ceil(left / DAY)} days left`,
    color: "sky",
  };
}
