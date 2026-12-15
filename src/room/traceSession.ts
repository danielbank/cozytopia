/**
 * Random ids that group one Room tab's (or one Planning session's) model calls
 * in the server's traces. They identify nothing: a fresh one each tab and each
 * session, never stored, and nothing about the visitor in them.
 */

export const newTraceSession = (): string => crypto.randomUUID().replace(/-/g, "");

let room: string | null = null;
/** This tab's id for room requests and setlists. */
export const roomTraceSession = (): string => (room ??= newTraceSession());
