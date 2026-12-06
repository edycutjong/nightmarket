# For judges: Semalam: Night Market 🏮

> **Your subreddit is the opponent. Seal up to three rules for your night-market stall; overnight every stall plays 300 turns. Breakfast: who robbed you?**

This page is the short version: what to tap, what has been measured, how to reproduce it, and what is not done yet.

## The 30-second path

No account setup, no keys, no cloning. Everything happens inside one Reddit post.

1. **Open tonight's Night post** in [r/SemalamNightMarket](https://www.reddit.com/r/SemalamNightMarket/): the first is
   [Night 1](https://www.reddit.com/r/SemalamNightMarket/comments/1ye2u34/), then a new post after every 08:00 UTC settle.
   The app is installed there and stays unpublished, as the event asks.
2. **Watch last night's replay** (or tap **skip**): the whole market's night, with the stalls that robbed the most named.
3. **Pick a ticket** (Haggler, Steady Hand, Pickpocket, Tit for Tat). An **instant practice night** plays it against
   last night's real market, so you see how it would have done before you commit.
4. Optionally add or change **one rule**, then tap **SEAL FOR NIGHT n**. Your rules stay hidden until the close.
5. **Come back after 08:00 UTC** for breakfast: your rank and who robbed you, replayed turn by turn, and a new Night post.

## Receipts

Every number below comes from a command or a file in this repo.

| What | Value | Where it comes from |
|---|---|---|
| Tests | 157 passing in 18 files | `npm test` |
| Property test | 2,000 generated markets per run (2 to 41 stalls, random policies, ids and seeds), each settled twice | `src/shared/__tests__/sim.property.test.ts` |
| Engine invariants it checks | input order never changes the result hash; every stall is ranked exactly once; coins stay within [0, 20 + 300 × max gain]; ranking ordered by coins, then fewer steals | same file |
| Permission boundary | logged-out seal → 401 with no write; playtest-only tools refuse in a public subreddit even with the mod setting on, leaving Redis unchanged | `src/server/__tests__/permissions.test.ts` |
| Golden vectors | the ported engine reproduces the original Semalam result hashes | `src/shared/__tests__/vectors.test.ts` |
| Engine speed | p50 16.53 ms / p95 32.02 ms for a 230-stall night; p50 3.05 ms at 31 stalls (Node 22, Apple M1 Max) | [`evidence/bench-engine.json`](evidence/bench-engine.json), `npm run bench` |
| E2E | 12 Playwright tests × 2 browser profiles (desktop Chrome, Pixel 7) = 24 passing | `npm run e2e` |
| Landing page (Lighthouse, desktop, local preview) | performance 100 · accessibility 100 · best practices 100 · SEO 92 | `npm run lighthouse` |
| Upload readiness | `devvit.json` validates against Reddit's published schema; every referenced file and endpoint exists | `npm run devvit:ready` (CI Stage 6) |

## Reproduce it

**The real thing (on Reddit):**

```bash
npm install
npm run build
npx devvit login          # your Reddit account
npx devvit upload         # uploads an unpublished app under your account (rename "name" in devvit.json first)
npx devvit install <your-test-subreddit>
```

Installing runs a house-only Night 0 so the first post has a night to replay; the `0 8 * * *` scheduler task settles
each night and posts the next one.

**Local preview harness (not Reddit):** `npm run build && npx tsx scripts/preview.ts` → http://localhost:5180/game.html.
It runs the real market code on an in-memory Redis with a simulated Reddit API and local fixture stalls. The README GIF
and the demo video were recorded on it, and the E2E suite runs against it; it is not evidence of behaviour on Reddit.

## Honest limitations

1. **No redditor has sealed yet.** The scheduler settled Nights 2 to 8 live in the playtest subreddit by itself
   (12 to 21 ms per settle, [`evidence/live-settles-2026-12-05.txt`](evidence/live-settles-2026-12-05.txt)), but with 30 house
   stalls only. The public demo sub went live on 6 Dec 2026; its first settle is 7 Dec, 08:00 UTC.
2. **Operator seed, not public randomness.** Each night's seed is committed (keccak256) when its post is created and
   revealed after the close, and anyone can re-run the engine to reproduce the stored result hash. The original Semalam
   used the drand beacon; this port does not.
3. **Unpublished app.** As the event asks, the app is not published, so the nightly settle comment comes from the app
   account.

## Links

- Play: https://www.reddit.com/r/SemalamNightMarket/
- Devpost entry: https://devpost.com/software/semalam-night-market
- Repo: https://github.com/edycutjong/nightmarket · [README](README.md) · [PORT.md](PORT.md) (what was ported from Semalam)
- Devvit app: https://developers.reddit.com/apps/semalam-market
- The original game: https://semalam.edycu.dev · https://github.com/edycutjong/semalam
- Hackathon: https://redditgameofday2026.devpost.com/
