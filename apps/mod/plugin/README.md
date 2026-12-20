# Cozytopia Station

`/cozy` plays [Cozytopia](https://cozytopia.app)'s lo-fi Track through your speakers while Claude works. A "now playing" row sits above the prompt, and every Claude Code session on your computer shares the same band.

## Install

```
/plugin install cozytopia --marketplace danielbank/cozytopia
```

On Claude Code before 2.1.275, add the marketplace first:

```
/plugin marketplace add danielbank/cozytopia
/plugin install cozytopia@cozytopia
```

It needs:

- **macOS** (Apple silicon or Intel), in the terminal.
- **Node 22 or newer** on your `PATH`. If it's missing or too old, `/cozy` says so. Get it from [nodejs.org](https://nodejs.org).

The first start downloads the band's samples (a few MB) from cozytopia.app and keeps them in `~/Library/Caches/cozytopia`.

## Commands

| Command | What it does |
| --- | --- |
| `/cozy` | Start the Station, or stop it if it's playing |
| `/cozy next` | Skip to the next Song |
| `/cozy pause` | Pause or resume |
| `/cozy vol 40` | Set the volume, 0–100 |
| `/cozy stay` | Keep playing this Song (toggle) |
| `/cozy vibe rainy` | Put on a named Vibe: `rainy`, `late-night`, `deep-focus`, `bossa`, `sunny` or `fireside` |
| `/cozy vibe slower, more rain` | Change the Vibe in your own words (read by Haiku) |
| `/cozy status` | What's playing now |
| `/cozy stats` | CPU, memory and drift of the player |
| `/cozy jam` | Play along from the keyboard |
| `/cozy stop` | Stop the music |

The band keeps playing while any session is open and stops when the last one exits (about 10 seconds later if that session crashed instead). The Vibe is remembered between starts.

## What it trusts

- **The npm registry, for the audio binaries.** The player ships [node-web-audio-api](https://github.com/ircam-ismm/node-web-audio-api) 2.3.0's prebuilt macOS binaries, which run inside it. They are the registry's own files: `player/provenance.json` lists each file's sha256 with the `pnpm-lock.yaml` integrity, and CI fails any change whose shipped files differ from what `pnpm install` installs. A release also has to match what `apps/mod/release.mjs` builds from its commit.
- **cozytopia.app, for the samples.** They're fetched over HTTPS and decoded as audio, with no hash list: whoever runs the site already decides what the band sounds like there.
- **You, for steering.** The player listens on a socket in your own temporary folder (`$TMPDIR`, or `~/Library/Caches/cozytopia` without one), so anything running as you can play, pause, change the Vibe or stop it, and nothing running as anyone else can. There's no token, because a program running as you can already read your files.
- **This repo's `main`, for updates.** Installing and updating take the plugin as it is on `main`; a release is a reviewed pull request that bumps the version.

Free-text Vibes (`/cozy vibe slower, more rain`) go to Haiku through Claude Code, like the rest of your session. Nothing you type is sent to cozytopia.app.

## Sound credits

Ambience Beds are trimmed, loudness-normalized excerpts of CC0 (public domain) recordings. No attribution is required, but it's given with thanks.

| Bed | Recording | Author | License |
| --- | --- | --- | --- |
| Rain | [Summer Rain on Terrace](https://bigsoundbank.com/summer-rain-on-terrace-s1019.html) | Joseph SARDIN, BigSoundBank.com | CC0 |
| Fireplace | [Fireplace #3](https://bigsoundbank.com/fireplace-3-s2855.html) | Joseph SARDIN, BigSoundBank.com | CC0 |
| Wind | [Wind in the Trees](https://bigsoundbank.com/forest-wind-in-the-trees-s0904.html) | Joseph SARDIN, BigSoundBank.com | CC0 |
| Vinyl crackle | [Vinyl Crackle 33RPM](https://freesound.org/s/471007/) | yfjesse, Freesound | CC0 |

The sampled Instruments are a few notes each from free sample libraries, folded to mono, trimmed, leveled and encoded. The CC0 ones need no attribution, but it's given with thanks; the Rhodes is CC BY 4.0 and credited as its licence asks.

| Instrument | Source | Author | License |
| --- | --- | --- | --- |
| Piano | Upright Piano, [VS Chamber Orchestra: Community Edition](https://github.com/sgossner/VSCO-2-CE) | Versilian Studios (Sam Gossner) and Ivy Audio (Simon Dalzell) | CC0 |
| Soft piano | [Osiris Piano](https://github.com/sfzinstruments/Osiris_Piano) (una corda) | Karoryfer Samples and Versilian Studios | CC0 |
| Rhodes | Samples from [jRhodes3d](https://github.com/sfzinstruments/jlearman.jRhodes3d), trimmed and re-encoded | Jeff Learman | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Harp | [VS Chamber Orchestra: Community Edition](https://github.com/sgossner/VSCO-2-CE) | Versilian Studios (Sam Gossner) | CC0 |
| Double bass | [Sneakybass](https://github.com/sfzinstruments/karoryfer.sneakybass) | Karoryfer Samples | CC0 |
| Electric bass | [Pastabass](https://github.com/sfzinstruments/karoryfer.pastabass) | Karoryfer Samples | CC0 |

The player bundles [Tone.js](https://tonejs.github.io) (MIT) and ships [node-web-audio-api](https://github.com/ircam-ismm/node-web-audio-api) (BSD-3-Clause) with its macOS binaries.

## License

[MIT](https://github.com/danielbank/cozytopia/blob/main/LICENSE)
