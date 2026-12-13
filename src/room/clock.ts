/**
 * The live clock: a Room shows the light of its place's current local time
 * (Tokyo at night while it's morning where you are), and it keeps moving
 * while you study. A Scene names its place's IANA time zone; "local" means
 * your own clock.
 */

const formatters = new Map<string, Intl.DateTimeFormat | null>();

function formatter(timeZone: string): Intl.DateTimeFormat | null {
  if (!formatters.has(timeZone)) {
    try {
      formatters.set(timeZone, new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "numeric", hourCycle: "h23" }));
    } catch {
      formatters.set(timeZone, null); // not a real time zone
    }
  }
  return formatters.get(timeZone) ?? null;
}

/** The time of day at `timeZone`, in hours (2.5 = 2:30am), or null for an unknown zone. */
export function localHour(timeZone: string, now: Date = new Date()): number | null {
  if (timeZone === "local") return now.getHours() + now.getMinutes() / 60;
  if (!timeZone) return null;
  const f = formatter(timeZone);
  if (!f) return null;
  const parts = f.formatToParts(now);
  const h = Number(parts.find((p) => p.type === "hour")?.value);
  const m = Number(parts.find((p) => p.type === "minute")?.value);
  return Number.isFinite(h) && Number.isFinite(m) ? (h % 24) + m / 60 : null;
}
