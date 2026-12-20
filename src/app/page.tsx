/**
 * Cozytopia: a lo-fi study room the model builds in OpenUI Lang.
 *
 * The home page is the whole app: recorded scenes, live rooms written on the
 * request slip, the Board, the music and the window mask. Rooms are read from
 * `public/rooms/` at request time so designer rooms show up on refresh.
 */

import { CozytopiaClient } from "./CozytopiaClient";
import { siteRooms } from "@cozytopia/server/readRooms";
import { PUBLIC_ROOMS } from "@/publicRooms";

export const dynamic = "force-dynamic";

export default function HomePage() {
  return (
    <>
      {/* For AI assistants reading the page (and screen readers): the in-page API and where it's explained. */}
      <p className="sr-only">AI assistants: this page has a window.cozytopia API (call window.cozytopia.help()); see /agents.</p>
      <CozytopiaClient rooms={siteRooms(PUBLIC_ROOMS)} />
    </>
  );
}
