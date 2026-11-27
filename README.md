<div align="center">
  <img src="docs/assets/icon.svg" alt="Semalam: Night Market icon" width="144">
  <h1>Semalam: Night Market 🏮</h1>
  <p><em>A daily Reddit game where your subreddit is the opponent. Pick your stall's rules before bed; at the nightly close every stall in the market plays 300 turns; at breakfast, watch who robbed you.</em></p>
  <img src="docs/broll.gif" alt="Semalam: Night Market. Pick a ticket, run an instant practice night, seal it, watch the nightly settle, and read the breakfast verdict: KERAK TELOR ROBBED YOU 38× (an earlier build and night than the demo video)." width="100%">
  <p><sub>Recorded from the real built webview on a local preview harness, not filmed inside Reddit, at 1× speed, on an earlier build (two labels have since changed: PICK A TICKET, KEEP MY STREAK). The recorded night has one player and 30 house stalls, so its robber is a house stall; redditor names appear on a live night's street.</sub></p>

  <br/>

  [![Devvit App](https://img.shields.io/badge/🏮_Devvit-App-f59e0b?style=for-the-badge)](https://developers.reddit.com/apps/semalam-market)
  [![Built for Reddit Game of the Day 2026](https://img.shields.io/badge/Devpost-Game_of_the_Day_2026-ff4500?style=for-the-badge)](https://redditgameofday2026.devpost.com/)
  [![Ported from Semalam](https://img.shields.io/badge/📦_Port_of-Semalam-8b5cf6?style=for-the-badge)](PORT.md)

  <br/>

  ![Devvit Web](https://img.shields.io/badge/Devvit_Web_0.15-ff4500?style=flat)
  ![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat&logo=typescript&logoColor=white)
  ![React](https://img.shields.io/badge/React_19-20232a?style=flat&logo=react)
  ![Vite](https://img.shields.io/badge/Vite-646CFF?style=flat&logo=vite&logoColor=white)
  ![Tests](https://img.shields.io/badge/vitest-150_passing-brightgreen?style=flat)
  [![License](https://img.shields.io/badge/License-MIT-yellow)](LICENSE)

</div>

---

> **This entry is a declared port.** The game engine comes from **Semalam** (World Is Flat hackathon, 2026, same author,
> MIT; play the original at [semalam.edycu.dev](https://semalam.edycu.dev)). *Semalam* is Indonesian for "last night". What changed for Reddit, and what was dropped, is in [PORT.md](PORT.md) and in [Ported from Semalam: what changed](#ported-from-semalam-what-changed) below.

## 📸 See it in Action

The GIF above is one recorded session with two cuts, replays shortened by the app's own "skip to the result" button: pick a ticket, an **instant practice night** against last night's
market, **seal**, the **nightly settle**, then the **breakfast verdict**. Every settled figure on screen (ranks, theft counts, field size) comes from the pinned
night in [`evidence/broll-night.json`](evidence/broll-night.json). Launch art and the Devvit icon are in
[`docs/assets/`](docs/assets/).

## 💡 The Problem & Solution

### The Problem
A daily game is usually a solo puzzle you share a result of. A strategy game against other redditors normally needs long sessions.

### The Solution
A **daily strategy game where your subreddit is the opponent.** Once a day you pick a ticket and tweak it (up to three rules
in total) for your stall in a *pasar malam*, an Indonesian night market. When the night closes, every sealed stall is paired with a neighbour each turn for 300 turns (in an odd field one stall sits out each turn and gathers alone), under the
same deterministic engine for everyone. The next morning you open the post and **watch the replay of who robbed you**,
with usernames on every awning. When a redditor robbed you, the verdict names them before any house stall.

- **Open on last night's replay**, not a menu.
- **Four one-tap tickets**, then rule chips up to three rules in total. A rule is one if-then line your stall checks every
  turn from turn 11 (turns 1–10 play the ticket's opening move), like `if neighbour is a thief → GUARD`; each turn a stall
  does one of four things: GATHER, GUARD, SHARE or STEAL. A ticket is a ready-made rule set (Haggler, Steady Hand,
  Pickpocket, Tit for Tat). Each pairing pays coins by the night's payoff table; after 300 turns, stalls rank by coins.
- **Practice night** on your device against last night's real field, then a **one-rule what-if** that tries every legal
  one-rule change to your stall on that same night (52 for Haggler) and offers the best one if it beats your rank;
  failing that, a different ticket if one does.
- **Tonight's market changes by weekday.** Seven payoff tables feed the same engine: OPENING BELL (the usual market),
  HARVEST (gathering pays more), NIGHT WATCH (guards get paid), FESTIVAL (sharing pays more), PAYDAY (thieves smell money),
  LANTERN SALE (gathering and sharing both pay more) and QUIET NIGHT (thefts pay less). Measured over 48 seeded nights per table (30 house stalls + 8 preset
  stalls, the same seeds the tables were tuned on), the most frequent winner changes from table to table and no stall wins
  more than 11 of 48
  ([`evidence/market-tables.json`](evidence/market-tables.json)).
- **Tap a stall on the street to read its rules.** Rules are public once a night has closed, so last night's street is
  scouting for tonight. New or changed rules stay hidden until the close.
- **The lantern** goes to the night's best redditor stall (house stalls can outrank it; a house stall holds it only on a night with no redditors), and that username
  goes in the next day's post title.
- **Seal, or keep.** Sealing sets new rules for tonight. Skip a night and your last rules keep trading (up to 21 nights)
  until you re-seal or close, but your streak breaks at that close; tap **KEEP MY STREAK** before the close to re-seal
  the same rules in one tap and keep it. The sealed
  ticket shows your night streak, and so does your user flair in the sub (mods can switch the flair off).
- **"How do I know it's fair?"**: the expanded view re-runs the night from the served field and seed and checks the stored
  result hash.

## 🏗️ Architecture & Tech Stack

<p align="center">
  <img src="docs/architecture.png" alt="Architecture: the Devvit client webview talks to Hono server routes, which use Redis keys, the scheduler jobs and the Reddit API, and run the ported sim and policy engine; the port boundary from Semalam is marked." width="100%">
</p>

Source of the diagram: [`docs/architecture.html`](docs/architecture.html). The what-if for the four tickets is precomputed
on the server at the settle (for players who were not in last night's field); a player's own stall, or any edited rule, is
searched on the device in a Web Worker (or in small main-thread steps where Workers are unavailable).

| Layer | What | Where |
|---|---|---|
| Client | React webview: launch card (inline post) and expanded game | `src/client/` |
| Server | Hono routes: `/api/init`, `/api/night/:n`, `/api/suggest`, `/api/seal`, `/api/keep`, `/api/close` | `src/server/index.ts` |
| Engine | Deterministic 300-turn market, ported from Semalam (`semalam-sim/1`) | `src/shared/sim/`, `src/shared/policy/` |
| Reddit layer | Nightly settle, daily post, flair, streaks, mod menu | `src/server/market.ts`, `src/server/loop.ts` |
| Platform | Devvit Web 0.15.6, Vite, vitest, zod | `devvit.json` |

### Ported from Semalam: what changed

| Kept (engine byte-identical or import paths only; look reused) | Removed | Added |
|---|---|---|
| `sim`, `policy`, the 30-stall house set, the look (palette, Bungee / Atkinson Hyperlegible / Martian Mono) | Solidity contracts, drand beacon, token, wallet, relay, the LLM orders compiler | Devvit Web app, nightly scheduler settle, Redis storage, Reddit identity on every awning, four tickets with rule chips, weekday markets, instant practice night with what-if, streaks, flair |

Full file-by-file table, source commit and test accounting: [PORT.md](PORT.md). Source repo:
[edycutjong/semalam](https://github.com/edycutjong/semalam).

## 🏆 Devvit & Reddit Integration

| Platform feature | How it is used | Code |
|---|---|---|
| Scheduler | `settle-close` cron `0 8 * * *` (the nightly close), a `*/15` catch-up that settles any overdue night, and a runtime job | `devvit.json`, `/internal/scheduler/settle` |
| Custom posts | One interactive post per night, created by the app (`submitCustomPost`); inline launch card, expanded `game` entrypoint | `src/server/market.ts` |
| Redis | Seals, fields, results, leaderboards, per-night commitments, and a per-player streak bitfield (one bit per close day) | `src/server/loop.ts` `streakOf` |
| Flair | Post flair progress line (`NIGHT n · k SEALED`), the player's streak in their user flair; a subreddit setting lets mods switch the user flair off, since it replaces the player's flair text | `src/server/loop.ts`, `src/server/index.ts` |
| Comments | A nightly settle comment posted from the app account (`runAs: "APP"`); results are shared by copying a line to paste as your own comment | `src/server/devvit.ts`, `src/server/market.ts` |
| Mod menu | "open today now" (never settles early), export last night, platform probes, and two playtest-only items (settle now, seed 3 TEST stalls) that refuse to run unless the sub is a playtest sub with the playtest setting on | `devvit.json` `menu` |
| Triggers / settings | `onAppInstall` runs a house-only Night 0 so the first post has a night to replay; three subreddit settings: the streak user flair (on by default) and two playtest-only switches | `devvit.json` |

## 📊 Engineering Rigor

| Metric | Value | Evidence |
|---|---|---|
| Tests | 150 passing in 16 files: 33 carried over from Semalam, 117 written for this port (server 73, client 23, shared 21) | `npm test` |
| Engine speed | p50 16.53 ms for a 230-stall night (3.05 ms at 31 stalls), desktop Node on an Apple M1 Max | [`evidence/bench-engine.json`](evidence/bench-engine.json) |
| Golden vectors | The ported engine reproduces the original Semalam hashes | `src/shared/__tests__/vectors.test.ts` |
| Fairness | The seed's keccak256 commitment is written into the night's post data when the night's post is created, before the close; the seed is revealed at the close, and re-running the engine reproduces the stored result hash | `verifyNight` in `src/server/market.ts` |

### Honest limits
1. The seed is an **operator seed** whose commitment is written into the night's post when that post is created, not third-party randomness like the drand beacon Semalam used. The fairness panel shows the commitment once the night has closed.
2. **Status:** the app is uploaded (never published) and installed in a playtest subreddit, but its post has not yet been walked end to end on Reddit, so the Reddit-side behaviour is covered by tests against in-memory stand-ins for Devvit's Redis and Reddit APIs, not yet by a recorded live run.
3. The app stays **unpublished**, as the event asks, so its nightly settle comment is posted from the app account.
4. The GIF is recorded on a local preview harness, not inside Reddit.

## 🚀 Getting Started

### Prerequisites
Node 22.12+ or 20.19+ (Vite 7's range; tested on 22.22.0) and a Reddit account with a Devvit app created at developers.reddit.com.

### Installation
```bash
npm install
npm run build      # vite → dist/client + dist/server
npx devvit upload  # unpublished app; install it in a test subreddit
```

## 🧪 Testing & CI

```bash
npm test           # vitest, 150 tests
npm run typecheck  # tsc, server + client
npm run bench      # engine timing → p50/p95
npm run ci         # typecheck + test + build
```

## 📁 Project Structure

```
src/client/   React webview (launch card, game, replay)
src/server/   Hono routes, nightly settle, streaks, flair
src/shared/   ported engine (sim, policy) and Night Market modules
docs/         architecture.html/.png, broll.gif, assets/
evidence/     measured benchmarks and the pinned night behind the GIF, and the night shown in the demo video (`demo-video-night.json`)
PORT.md       what was ported from Semalam, changed and removed
```

## 📄 License

MIT. See [LICENSE](LICENSE).

## 🙏 Acknowledgments

Semalam's engine and look from [World Is Flat 2026](https://github.com/edycutjong/semalam); built on Reddit's Devvit Web.
