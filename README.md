# Cozytopia

A lo-fi study room that builds itself while you watch, and a plan for your schoolwork pinned to its wall. 🌧️🎹

Students who struggle to keep track of their work rarely lack a to-do app. What's hard is turning "a history project, sometime in January" into a first step small enough to start tonight, and then sitting down to start it. Cozytopia helps with both. A short **Planning session** asks about what's due, one tappable question at a time, and builds a **System** of sticky notes: today's must-dos as concrete, timed steps, countdowns to deadlines, big projects broken down, and a place for loose ends. Then it builds a **Room** to do the work in: a scene, its light, weather falling only through the window, and a lo-fi jazz band counting in one instrument per bar.

The model never answers in chat text. Every answer is an [OpenUI Lang](https://www.openui.com) program, and the app turns each finished line into something real on screen.

Built for [Burn The Chat](https://www.burnthechat.com), the OpenUI buildathon, and submitted to its [Application track](https://www.burnthechat.com/#track-application).

- **Live app:** <https://cozytopia.app>
- **Demo video:** <https://youtu.be/EVsJCb1nWdA>
- **In a Claude chat:** add `https://cozytopia.app/api/mcp` as a custom connector ([how](#open-it-in-a-claude-chat))
- **In Claude Code:** `/plugin install cozytopia --marketplace danielbank/cozytopia`, then `/cozy` ([more](#play-it-in-claude-code))

## Why it's built this way

The Application track is judged on usefulness, interface fit and polish. Here's how Cozytopia approaches each one.

**Usefulness: it solves a real problem.** Cozytopia is for ADHD and autistic teens with executive-function gaps. It was designed around one real student, a bright 14-year-old who struggles with getting started, with time, and with breaking big projects down. It supports students; it doesn't diagnose or treat anything, and the student never sees a clinical word.

- **It meets the student where they are today.** Before the model asks anything, the pad asks two things: how much energy they have, and three quick questions about dates, steps and starting. The answers set a **Responsibility level**, which the student sees in their own words and can change: *Keep track of most of it for me*, *Let's share it*, or *I'll lead, back me up*. That level decides how much the plan writes out (every step and a start day for each thing, or just the due dates) and how long a step may be. It also decides whether answers are tapped or typed: typing is offered only to a student who leads, on a normal day.
- **It gets shorter when things are hard.** A low-energy student starts on the short path: what's due this week, a check on today, and done. Two skips or "I don't know"s in a row switch them onto it mid-session. Every question has *skip*, *I don't know* and *build it now*. A vague answer gets one follow-up with concrete chips; if it's still vague, it goes into Loose ends, worded as the student wrote it.
- **It holds outside the head what's hard to hold inside it.** The plan is built from ten jobs checked against executive-function research, following Barkley's advice to "externalize time, information and motivation". Countdowns make time visible. A project becomes 3–7 steps, and the first is an if-then starter: "When I get home Monday, I open the doc and write the title". Every must-do is a step you could start now, with its minutes, never "study" or "work on". A Focus block says how it ends and what comes next, which helps with transitions. A Routine is a default with a low-day version, not a rule.
- **There's no shame on the wall.** No red, no "overdue", no streaks and no count of misses, and demands are worded as options. A must-do that gets trimmed moves to Loose ends; it's never dropped. A **Rough day** lightens Today, Routine and Focus block until midnight, leaves no record, and never lowers the level. The model never makes up a date, a task or a reward, and each sticky carries one line on why it helps.
- **The student's own AI can keep it and drive it.** There are no accounts; the Board lives in the browser. **Copy for your AI** gives the student's assistant a Snapshot: a setup link, the same data as readable JSON, and a link to [`/agents`](packages/room/src/share/agentsDoc.ts). That makes the AI the long-term memory. It can hand the room and plan back later, or write a new plan from a conversation as a setup link. `/agents`, `/agents.md` and `/llms.txt` document the format, generated from the planning library so they can't drift from what the app accepts. An AI working in the student's browser can use `window.cozytopia` (`snapshot()`, `summary()`, `open()`, `request()`), which goes through the same paths the student does. Every change it makes shows what changed, with Undo. **With a friend** shares just the room, never the plan.

The study room is part of the help too: sound, light and a timer make it easier to sit down and start.

**Interface fit: the right screen for each answer.** Nothing here is a chat window.
- A planning question arrives as a sticky with 2–4 answer chips, and it peels away once it's answered. The plan lands on the Board as notes you can drag, tick and edit.
- A room request becomes the room itself: canvas, music and notes.
- A follow-up ("make it snow") patches only the statements that change, while the band keeps playing.

**You tap and click, not just type.** Planning runs on taps; its shortest path is about seven. Rooms come from a place picker and the radio's suggestion chips. Stickies are dragged, ticked and edited by hand. The back of the request slip ("Fine-tune") has controls for the band, ambience, weather, time of day and lamps. Typing is there when you want it, on the request slip or in typed answers.

**Polish: it feels finished.**
- Rooms stream in line by line, and nothing waits for the whole program.
- The music is procedural lo-fi jazz on real jazz-standard changes, played on sampled instruments with CC0 ambience beds.
- The bundled rooms each come with hand-made window masks, so weather never falls indoors.
- Deleted stickies go to **Recently deleted**, and nothing is lost when you plan again.

## How a room is written

```
root = Room("Rainy Tokyo, 2am", scene, track, board, radio)
scene = Scene("kyiv-study-alcove", 2, [lamp, rain])
lamp = Lamp("desk", "warm", 0.8)
rain = Rain(0.65, 0.25)
track = Track("autumn-leaves", 70, [keys, bass, drums, lead], [vinyl, drizzle])
keys = Player("keys")
…
board = Board([plan])
plan = Sticky("## Tonight\n- [ ] Read chapter 4 …", "mint")
```

Every statement drives something real, and each one takes effect as soon as it finishes streaming:

| Statement | What it does |
|---|---|
| `Scene`, `Lamp`, `Rain`, `Snow` | The room, drawn on a canvas: time-of-day light, named lamps with their own glow and flicker, and weather **cut to the window glass** by a mask, so it never rains indoors. |
| `Track`, `Player`, `Bed` | The music: procedural lo-fi jazz on the **chord changes** of a jazz standard (never its melody), looping short cells of its changes through an intro, A and B sections and an outro, with a vibraphone or flute melody that states a short hook exactly and then varies it (the keys take the hook when the melody is off). Players join on bar lines; ambience beds (rain, vinyl crackle…) play underneath. |
| `Board`, `Sticky`, `Timer`, `Remove` | Paper sticky notes in markdown, delivered onto your Board: it places them, and from then on they're yours to drag, edit, tick and delete. A `Sticky` can rewrite one already there (`replaces`); `Timer` posts a study timer; `Remove` deletes stickies only when you ask. Your request sits on the **request slip**, the ruled card clipped bottom-left: write on it and press Enter (or its Send stamp) to change the room. The stamp shows the build: Building…, Built, or Retry. |
| `Radio`, `Suggest` | The radio in the corner: what the band is playing (click to copy), with 2–3 suggestion chips the model writes for this room. A chip is `Suggest("rain gets heavier", @ToAssistant("Make the rain heavier"))`: tapping it sends that request, and the room changes in place. |

The model picks parameters; it never writes notes or pixels.

## How a plan is written

Each turn of a Planning session is one OpenUI Lang program: the next question, and the whole plan so far.

```
root = Turn(next, plan)
next = CheckToday()
plan = System([today, maths, dump, reset])
today = Today([m1, m2], [t1], "Only the first Must", "", "Find 3 sources for the history project")
m1 = Step("Open the maths sheet and do question 1", 10)
…
maths = Deadline("Maths sheet", "2026-12-15")
```

`next` is one of `Ask` (2–4 tappable chips), `AskText`, `CheckToday`, `CheckSteps` or `Done`. The Planning pad shows it as soon as that line has streamed in, and adds *type my own*, *skip*, *I don't know* and *build it now* by itself. When the session ends, the `System` lands on the Board as stickies, each in its zone: Doing, Coming up or Keeping.

## Run it

```bash
npm install
npm run dev
```

Open <http://localhost:3000>, put sound on, and pick a scene. The click is what lets the browser start audio.

If `npm install` complains about peer dependencies (OpenUI's UI packages declare zustand 4; this app uses 5), `.npmrc` already sets `legacy-peer-deps=true`.

## Open it in a Claude chat

Cozytopia is also an MCP app: Claude opens a room right in the conversation, with its painted window, the Board's stickies, and the band after a tap.

1. In Claude, open **Settings → Connectors**, choose **Add custom connector**, and enter `https://cozytopia.app/api/mcp`.
2. In a chat, ask Claude to open a Cozytopia room, or paste a Snapshot from the app's **Copy for your AI**.

It's free and needs no sign-in. A Free plan has room for one custom connector. Claude can reopen the room with changes, for example `tidy` to organize the Board. The server is [`src/app/api/mcp/route.ts`](src/app/api/mcp/route.ts), and the room it shows is built from [`src/mcp/view/`](src/mcp/view/).

## Play it in Claude Code

The Station plays the same band through your speakers while Claude works, with a "now playing" row above the prompt. On macOS with Node 22 or newer:

```
/plugin install cozytopia --marketplace danielbank/cozytopia
```

Then `/cozy` starts or stops it. Its commands are in [`apps/mod/plugin/README.md`](apps/mod/plugin/README.md). From a checkout, `claude --plugin-dir apps/mod/plugin` runs it from the player's source; `node apps/mod/release.mjs` builds the bundle a release ships.

## Where things live

| Area | Path |
|---|---|
| Planning component library (OpenUI) and session | [`packages/room/src/planning/`](packages/room/src/planning/) |
| Welcome pad and place picker | [`src/lobby/`](src/lobby/) |
| Board, stickies, request slip, Rough day | [`packages/room/src/board/`](packages/room/src/board/) |
| Share, Snapshots, `window.cozytopia` | [`packages/room/src/share/`](packages/room/src/share/) |
| Room component library (OpenUI) | [`packages/room/src/library.tsx`](packages/room/src/library.tsx) |
| Room canvas (scene, light, masked weather) | [`packages/room/src/RoomCanvas.tsx`](packages/room/src/RoomCanvas.tsx) |
| Recorded streams | [`packages/room/src/streams.ts`](packages/room/src/streams.ts) |
| Music engine (Tone.js) | [`packages/music/`](packages/music/): standards, reharmonization, motif development, voices, ambience beds |
| Ambience audio | [`public/ambience/`](public/ambience/) |

The home page opens on the Welcome pad: plan your work first, or go straight to a room. Everything then lives on one page: the Planning pad, recorded scenes, live rooms written on the request slip, the slip's back ("Fine-tune") for the band, ambience, weather, time of day and lamps, a toggle that shows the window mask, and stickies you add and arrange yourself: notes, checklists, tables and timers. Live rooms use the server's key from `.env` when the browser sends none.

## Tests

```bash
npm run test
```

## Built with

Next.js 16, React 19, TypeScript, Tailwind 4, [OpenUI](https://github.com/thesysdev/openui) (`@openuidev/react-lang` 1.3), [Tone.js](https://tonejs.github.io), [Zustand](https://github.com/pmndrs/zustand), react-markdown.

## Sound credits

Ambience Beds in `public/ambience/` are trimmed, loudness-normalized excerpts of CC0 (public domain) recordings. No attribution is required, but it's given with thanks.

| Bed | Recording | Author | License |
| --- | --- | --- | --- |
| Rain | [Summer Rain on Terrace](https://bigsoundbank.com/summer-rain-on-terrace-s1019.html) | Joseph SARDIN, BigSoundBank.com | CC0 |
| Fireplace | [Fireplace #3](https://bigsoundbank.com/fireplace-3-s2855.html) | Joseph SARDIN, BigSoundBank.com | CC0 |
| Wind | [Wind in the Trees](https://bigsoundbank.com/forest-wind-in-the-trees-s0904.html) | Joseph SARDIN, BigSoundBank.com | CC0 |
| Vinyl crackle | [Vinyl Crackle 33RPM](https://freesound.org/s/471007/) | yfjesse, Freesound | CC0 |

The sampled Instruments in `public/instruments/` are a few notes each from free sample libraries, folded to mono, trimmed, leveled and encoded by [`scripts/instrument-samples.ts`](scripts/instrument-samples.ts). The CC0 ones need no attribution, but it's given with thanks; the Rhodes is CC BY 4.0 and credited as its licence asks.

| Instrument | Source | Author | License |
| --- | --- | --- | --- |
| Piano | Upright Piano, [VS Chamber Orchestra: Community Edition](https://github.com/sgossner/VSCO-2-CE) | Versilian Studios (Sam Gossner) and Ivy Audio (Simon Dalzell) | CC0 |
| Soft piano | [Osiris Piano](https://github.com/sfzinstruments/Osiris_Piano) (una corda) | Karoryfer Samples and Versilian Studios | CC0 |
| Rhodes | Samples from [jRhodes3d](https://github.com/sfzinstruments/jlearman.jRhodes3d), trimmed and re-encoded | Jeff Learman | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Harp | [VS Chamber Orchestra: Community Edition](https://github.com/sgossner/VSCO-2-CE) | Versilian Studios (Sam Gossner) | CC0 |
| Double bass | [Sneakybass](https://github.com/sfzinstruments/karoryfer.sneakybass) | Karoryfer Samples | CC0 |
| Electric bass | [Pastabass](https://github.com/sfzinstruments/karoryfer.pastabass) | Karoryfer Samples | CC0 |

## Thanks

To [Thesys](https://www.thesys.dev), who made [OpenUI](https://www.openui.com) ([on GitHub](https://github.com/thesysdev/openui)) and sponsor Burn The Chat. Every Cozytopia room, and every plan the Planning session builds, is a small OpenUI Lang program.

## Read the history

The commits are written to be read in order, one layer at a time, from the most general to the most specific: music theory first, then the sound engine, the room's picture, the Board, the Room program, the System and Planning session, Share and your AI, the Welcome pad, and last the page that ties them together. Each commit says what its layer is and what it builds on, and each one typechecks and passes its own tests, so you can check out any of them.

```bash
git log --reverse --stat
```

The room first runs at "Add the room's picture": `npm run dev`, then open <http://localhost:3000/preview>.

This history was rewritten on December 13, 2026 so it reads clearly, layer by layer, instead of in the order it was first written over the buildathon.

## License

[MIT](LICENSE)
