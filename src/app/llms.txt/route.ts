/** The llms.txt convention: the same page for AIs, at the address agents look for first. */

import { agentsDoc } from "@cozytopia/room/share/agentsDoc";
import { originOf } from "@cozytopia/room/share/origin";

export function GET(req: Request) {
  return new Response(agentsDoc(originOf(req.headers)), { headers: { "content-type": "text/plain; charset=utf-8" } });
}
