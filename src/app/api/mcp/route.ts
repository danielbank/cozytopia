/**
 * PROTOTYPE (mcp-app branch): Cozytopia as an MCP app. One tool, `open_room`,
 * takes a Snapshot and shows the Embedded Room in the host's chat.
 * No model calls and no auth: the AI hands over a Snapshot it already has.
 */

import { createMcpHandler } from "mcp-handler";
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import { openRoom } from "@/mcp/openRoom";
import { ROOM_HTML } from "@/mcp/generated/roomHtml";

export const maxDuration = 60;

/** Where painted Stills' plates live (Vercel Blob). */
const BLOB_HOSTS = "https://*.public.blob.vercel-storage.com";

const ROOM_URI = "ui://cozytopia/room-v1.html";

/** Our own origin, which the frame loads the Stills, samples and ambience from. */
function originOf(req: Request): string {
  if (process.env.COZYTOPIA_ORIGIN) return process.env.COZYTOPIA_ORIGIN;
  const host = req.headers.get("x-forwarded-host") ?? new URL(req.url).host;
  const proto = req.headers.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

function descriptionFor(origin: string) {
  return `Open a Cozytopia room in the chat from a Snapshot: a painted room with live weather and lamps, a lo-fi jazz band (it starts when the user taps the room), and the student's sticky notes.

Use this to open a room. To change a room that's already open (a lamp, the time of day, the weather, the band), use the open widget's own tools instead: update_room changes it in place and get_room reads it. Calling open_room again opens a second copy, with its own music.

The snapshot is the JSON a Cozytopia setup link carries: { "v": 1, "room": {...}, "board"?: [...], "system"?: "...", "level"?: "...", "roughDay"?: "YYYY-MM-DD" }. If the user pasted a "Copy for your AI" Snapshot, pass its JSON as-is. "room" is { "scene": "<quick scene id>" } or { "program": "<OpenUI Lang Room program>" }; { "prompt": ... } is refused here. The format, the quick scenes and the room's settings are at ${origin}/agents.md.`;
}

function handlerFor(origin: string) {
  return createMcpHandler(
    (server) => {
      registerAppTool(
        server,
        "open_room",
        {
          title: "Open a Cozytopia Room",
          description: descriptionFor(origin),
          inputSchema: z.object({ snapshot: z.record(z.string(), z.unknown()).describe("The Snapshot JSON object") }),
          _meta: { ui: { resourceUri: ROOM_URI } },
        },
        async ({ snapshot }) => {
          const r = await openRoom(snapshot);
          if (!r.ok) {
            return {
              isError: true,
              content: [{ type: "text", text: `This Snapshot didn't open: ${r.reason}. The format is at ${origin}/agents.md.` }],
              structuredContent: { ok: false, reason: r.reason },
            };
          }
          const o = r.room.opened;
          const plan = o.board ? `${o.board.filter((s) => s.kind !== "vibe").length} stickies` : o.system ? `a plan of ${o.system.plan.length} parts` : "its own stickies";
          const lamps = [...new Set([...r.room.program.matchAll(/Lamp\(\s*"([^"]+)"/g)].map((m) => m[1]!))];
          const text = [
            `Opened "${r.room.title}" with ${plan}. It's open in the widget now; the user taps it to start the music.`,
            `To change this room, call the widget's update_room (lamp off: { "lamps": [{ "id": "${lamps[0] ?? "lamp"}", "on": false }] }); get_room reads it, with every lamp and cup id.${lamps.length ? ` Lamps lit by its program: ${lamps.map((l) => `"${l}"`).join(", ")}.` : ""}`,
            ...r.dropped.map((d) => `Note: ${d}.`),
          ].join("\n");
          return { content: [{ type: "text", text }], structuredContent: r.room as unknown as Record<string, unknown> };
        },
      );
      registerAppResource(server, "Cozytopia Room", ROOM_URI, { description: "The Embedded Room" }, async () => ({
        contents: [
          {
            uri: ROOM_URI,
            mimeType: RESOURCE_MIME_TYPE,
            text: ROOM_HTML.replace("__ORIGIN__", origin),
            _meta: {
              ui: {
                csp: { resourceDomains: [origin, BLOB_HOSTS], connectDomains: [origin, BLOB_HOSTS], baseUriDomains: [origin] },
                prefersBorder: false,
              },
            },
          },
        ],
      }));
    },
    { serverInfo: { name: "cozytopia", version: "0.0.1" } },
  );
}

async function handle(req: Request) {
  return handlerFor(originOf(req))(req);
}

export { handle as GET, handle as POST, handle as DELETE };
