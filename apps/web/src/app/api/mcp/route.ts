/**
 * Cozytopia as an MCP app. `open_room` takes a Snapshot and shows the
 * Embedded Room in the host's chat; `make_room_link` turns a room and a
 * greeting into a Room link to send, long and short (the short one is kept in
 * Blob, after the short-link Check). No auth: the AI hands over what it
 * already has, and short links are rate-limited per MCP session (else per
 * host IP) and capped per day for the whole site.
 */

import { createMcpHandler } from "mcp-handler";
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import { openRoom } from "@/mcp/openRoom";
import { MAX_EXTRA_STICKIES, makeRoomLink } from "@cozytopia/room/makeRoomLink";
import { MAX_CHARS } from "@cozytopia/room/board/model";
import { PAPER_COLORS } from "@cozytopia/room/paper";
import { ROOM_HTML } from "@/mcp/generated/roomHtml";
import { clientIp } from "@cozytopia/server/guard";
import { makeShortLink } from "@cozytopia/server/shortLinks";
import { MAX_WORDS_CHARS } from "@cozytopia/room/share/shortLink";

export const maxDuration = 60;

/** Where painted Stills' plates live (Vercel Blob). */
const BLOB_HOSTS = "https://*.public.blob.vercel-storage.com";

/** Orders copies opened in the same millisecond (supersession: the newest copy of a room wins). */
let opened = 0;

const ROOM_URI = "ui://cozytopia/room-v1.html";

/** Our own origin, which the frame loads the Stills, samples and ambience from. */
function originOf(req: Request): string {
  if (process.env.COZYTOPIA_ORIGIN) return process.env.COZYTOPIA_ORIGIN;
  const host = req.headers.get("x-forwarded-host") ?? new URL(req.url).host;
  const proto = req.headers.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

function descriptionFor(origin: string) {
  return `Open a Cozytopia room in the chat from a Snapshot: a painted room with weather and lamps, a lo-fi jazz band (it starts when the user taps the room), and the student's sticky notes.

Changing a room that's already open:
- If the open widget lists tools (update_room, arrange_board, move_stickies, get_room), use them: they change that room in place and answer with the result.
- Otherwise, call open_room again with the room's live Snapshot, changed. The widget keeps the live room in its model context (with the user's ticks and moves); start from that Snapshot, not an older one. The new copy replaces the old one. To organize the stickies, add "tidy": true and the widget lays them out at its real size.

The snapshot is the JSON a Cozytopia setup link carries: { "v": 1, "room": {...}, "board"?: [...], "system"?: "...", "level"?: "...", "roughDay"?: "YYYY-MM-DD" }. If the user pasted a "Copy for your AI" Snapshot, pass its JSON as-is. "room" is { "scene": "<quick scene id>" } or { "program": "<OpenUI Lang Room program>" }; { "prompt": ... } is refused here. The format, the board's layout fields, the quick scenes and the room's settings are at ${origin}/agents.md.`;
}

function handlerFor(origin: string, caller: string) {
  return createMcpHandler(
    (server) => {
      registerAppTool(
        server,
        "open_room",
        {
          title: "Open a Cozytopia Room",
          description: descriptionFor(origin),
          inputSchema: z.object({
            snapshot: z.record(z.string(), z.unknown()).describe("The Snapshot JSON object"),
            tidy: z
              .boolean()
              .optional()
              .describe(
                "Lay the stickies out in tidy rows once the room opens, in the board's order, with no overlaps at the widget's real size. For \"organize my stickies\" when the widget has no tools.",
              ),
          }),
          _meta: { ui: { resourceUri: ROOM_URI } },
        },
        async ({ snapshot, tidy }) => {
          const r = await openRoom(snapshot);
          if (!r.ok) {
            return {
              isError: true,
              content: [{ type: "text", text: `This Snapshot didn't open: ${r.reason}. The format is at ${origin}/agents.md.` }],
              structuredContent: { ok: false, reason: r.reason },
            };
          }
          const o = r.room.opened;
          const plan = o.board
            ? `${o.board.filter((s) => s.kind !== "vibe").length} stickies`
            : o.system
              ? `a plan of ${o.system.plan.length} parts`
              : "its own stickies";
          const lamps = [...new Set([...r.room.program.matchAll(/Lamp\(\s*"([^"]+)"/g)].map((m) => m[1]!))];
          const text = [
            `Opened "${r.room.title}" with ${plan}${tidy ? ", laid out in tidy rows" : ""}. It's showing in the widget; the user taps it to start the music. Any earlier copy of the room in this chat stands down.`,
            "To change it:",
            `- If the widget lists tools, use them: update_room for lamps, weather, time and band (lamp off: { "lamps": [{ "id": "${lamps[0] ?? "lamp"}", "on": false }] }), arrange_board to organize the stickies, move_stickies to move some, get_room to read it all.`,
            '- Otherwise, take the live Snapshot from the widget\'s model context, change it, and call open_room again (with "tidy": true to organize the stickies). Change lamps and weather in its "vibe", and sticky places in "board" (see agents.md, "The board\'s layout").',
            ...(lamps.length ? [`Lamps lit by its program: ${lamps.map((l) => `"${l}"`).join(", ")}.`] : []),
            ...r.dropped.map((d) => `Note: ${d}.`),
          ].join("\n");
          const key = { openedAt: Date.now(), seq: ++opened };
          return {
            content: [{ type: "text", text }],
            structuredContent: { ...r.room, ...key, ...(tidy ? { tidy: true } : {}) } as unknown as Record<string, unknown>,
          };
        },
      );
      server.registerTool(
        "make_room_link",
        {
          title: "Make a Cozytopia Room link with a greeting",
          description: `Make a link to send someone a season's greeting in a Cozytopia room: the room, plus a greeting sticky (and a few more if you like) that lands on their Board when they open it. One call per person. It returns the long link (it carries the whole card, nothing stored), and a short one, cozytopia.app/g/<words>-<tail>, which Cozytopia keeps for at least 60 days after it was last opened: send the short one when there is one. The short one isn't made when the card links to other sites, fails Cozytopia's check, or short links are resting; the reply says why.

"room" is a quick scene id (listed at ${origin}/agents.md), a Cozytopia Room link or setup link (the URL), or a Snapshot object. Only the room, its settings and any stickies a Room link already carries travel; a Snapshot's board, System, plan level, Rough day and Liked Songs are left behind, and the reply says so. To build a new room from words, the sender makes it on ${origin} and shares its Room link.`,
          inputSchema: z.object({
            room: z
              .union([z.string(), z.record(z.string(), z.unknown())])
              .describe("A quick scene id, a Cozytopia link URL, or a Snapshot object"),
            greeting: z.string().max(MAX_CHARS).describe("The greeting, as markdown: one sticky. Sign it; the link carries no name."),
            color: z.enum(PAPER_COLORS).optional().describe("The greeting sticky's paper (default butter)"),
            stickies: z
              .array(z.string().max(MAX_CHARS))
              .max(MAX_EXTRA_STICKIES)
              .optional()
              .describe("Extra stickies' texts (markdown), placed after the greeting"),
            words: z
              .string()
              .max(MAX_WORDS_CHARS)
              .optional()
              .describe("The short link's words, e.g. happy-new-year-john (default: the greeting's first line); a random tail is added"),
          }),
        },
        async (input) => {
          const r = await makeRoomLink(input, { origin });
          if (!r.ok) {
            return {
              isError: true,
              content: [{ type: "text" as const, text: `No link made: ${r.reason}. The format is at ${origin}/agents.md.` }],
              structuredContent: { ok: false, reason: r.reason },
            };
          }
          const short = await makeShortLink(
            { snapshot: r.snapshot, words: input.words || input.greeting },
            { origin, caller, by: "host" },
          ).catch((e: unknown) => {
            console.warn(`[links] make_room_link's short link failed: ${(e as Error).name}`);
            return { ok: false as const, kind: "unchecked" as const, reason: "Couldn't make a short link just now." };
          });
          const text = [
            short.ok ? `Short link (send this one): ${short.url}` : `No short link: ${short.reason}`,
            `Long link for "${r.title}" (${r.length} characters): ${r.link}`,
            short.ok
              ? `The short link fits a QR code${r.scannable ? ", and so does the long one" : "; the long one is too long to scan from a screen"}.`
              : r.scannable
                ? "The long link fits a QR code; Share on the site draws one."
                : "The long link is too long to scan as a QR code from a screen, so send it as a link.",
            ...r.dropped.map((d) => `Left behind: ${d}.`),
            "Opening it adds these stickies to the friend's Board and takes nothing away. To preview it here, call open_room with the snapshot in this result.",
          ].join("\n");
          const structured = { ...r, ...(short.ok ? { short: short.url } : { shortRefused: short.reason }) };
          return { content: [{ type: "text" as const, text }], structuredContent: structured as unknown as Record<string, unknown> };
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
    {
      serverInfo: { name: "cozytopia", version: "0.0.1" },
      // The tools never change, so no listen streams: a held one runs until maxDuration and times out.
      capabilities: { tools: { listChanged: false }, resources: { listChanged: false } },
    },
  );
}

/**
 * Who a call's short links count against. MCP calls come from the AI host's
 * servers, so the IP is the host's, shared by everyone using it: an MCP
 * session, when the host keeps one, narrows that to one conversation.
 */
function callerOf(req: Request): string {
  const session = req.headers.get("mcp-session-id");
  return session ? `mcp-session:${session.slice(0, 200)}` : `mcp-ip:${clientIp(req.headers)}`;
}

async function handle(req: Request) {
  return handlerFor(originOf(req), callerOf(req))(req);
}

export { handle as GET, handle as POST, handle as DELETE };
