/** The page for AIs as plain markdown (the twin of `/agents`). */

import { agentsDoc } from "@/share/agentsDoc";
import { originOf } from "@/share/origin";

export function GET(req: Request) {
  return new Response(agentsDoc(originOf(req.headers)), { headers: { "content-type": "text/markdown; charset=utf-8" } });
}
