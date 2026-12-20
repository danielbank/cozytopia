import path from "node:path";

/** The bundled Rooms the site serves from public/rooms, read from disk by @cozytopia/server/readRooms. */
export const PUBLIC_ROOMS = path.join(process.cwd(), "public", "rooms");
