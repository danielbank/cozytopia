/**
 * Room preview for the designer: lists every folder in `public/rooms/`, checks
 * its files, and shows it with live weather, light and lamps.
 * Read at request time, so new rooms appear on refresh with the dev server running.
 */

import { RoomPreview } from "@cozytopia/room/RoomPreview";
import { readRooms } from "@cozytopia/server/readRooms";
import { PUBLIC_ROOMS } from "@/publicRooms";

export const dynamic = "force-dynamic";

export default function PreviewPage() {
  return <RoomPreview rooms={readRooms(PUBLIC_ROOMS)} />;
}
