// Starts the machine's one Station player (player.mjs) in its own session
// (setsid) with no pipes, so it outlives the Claude Code session that started
// it, and returns once it's listening on STATION_SOCKET.
//
//   STATION_SOCKET=… node apps/mod/player/launch.mjs
//
// Exit 0: a player is listening there (this one, or another that already held
// the socket). Otherwise exit 1 with the player's last stderr line: it died
// before listening (a bad COZY_SAMPLES, an import that failed), or took longer
// than LAUNCH_WAIT_MS and was stopped.
//
// Kept apart from player.mjs so starting one doesn't load the native audio
// addon twice.

import { spawn } from "node:child_process";
import { mkdirSync, openSync, closeSync, readFileSync, renameSync, statSync, unlinkSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PLAYER = join(dirname(fileURLToPath(import.meta.url)), "player.mjs");
const SOCKET = process.env.STATION_SOCKET;
const LAUNCH_WAIT_MS = Number(process.env.LAUNCH_WAIT_MS ?? 12_000);

// The player's stderr goes to a file of its own until it's listening, so a
// death before then can be told; after that the file is unlinked (the player
// keeps writing to it, unseen) and STATION_LOG has the story.
// STATION_LOG is appended to by every player: past 1 MB, keep one older copy.
const LOG = process.env.STATION_LOG;
try {
  if (LOG && statSync(LOG).size > 1_000_000) renameSync(LOG, `${LOG}.1`);
} catch {}

// Beside the socket, in a folder of the person's own (made here if it's the
// ~/Library/Caches/cozytopia fallback and the first start), never shared /tmp/.
const own = SOCKET ? dirname(SOCKET) : tmpdir();
mkdirSync(own, { recursive: true });
const errPath = join(own, `cozy-station-launch-${process.pid}.err`);
const errFd = openSync(errPath, "w");
const child = spawn(process.execPath, [PLAYER], { detached: true, stdio: ["ignore", "ignore", errFd], env: process.env });
closeSync(errFd);

const lastLine = () => {
  try {
    return readFileSync(errPath, "utf8").trim().split("\n").filter(Boolean).pop() ?? "";
  } catch {
    return "";
  }
};
const done = (code, message) => {
  if (message) console.error(message);
  try {
    unlinkSync(errPath);
  } catch {}
  child.unref();
  process.exit(code);
};

const listening = () =>
  new Promise((ok) => {
    const c = connect(SOCKET);
    c.once("connect", () => (c.destroy(), ok(true)));
    c.once("error", () => ok(false));
  });

child.once("error", (e) => done(1, `couldn't run node: ${e.message}`));
child.once("exit", (code, signal) => {
  // 0: another live player holds the socket, and this one stood down.
  if (code === 0) done(0);
  else done(1, lastLine() || `the player stopped (${signal ?? `exit ${code}`})`);
});

if (!SOCKET) done(0);
const deadline = Date.now() + LAUNCH_WAIT_MS;
while (Date.now() < deadline) {
  if (await listening()) done(0);
  await new Promise((r) => setTimeout(r, 100));
}
child.kill("SIGKILL");
done(1, `the player didn't start listening within ${LAUNCH_WAIT_MS / 1000} s${lastLine() ? `: ${lastLine()}` : ""}`);
