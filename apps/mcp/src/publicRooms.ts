import path from "node:path";

/**
 * The site's bundled Rooms, read from disk in apps/web/public/rooms. next.config.ts
 * traces them into this app's function, at the same path beside it.
 */
export const PUBLIC_ROOMS = path.join(process.cwd(), "..", "web", "public", "rooms");
