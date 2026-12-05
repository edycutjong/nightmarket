# PORT.md — Night Market is a declared port of Semalam

**Semalam: Night Market** ports the game engine of **Semalam** (World Is Flat hackathon, 2026), a nightly
strategy game by the same author, to Reddit's Developer Platform (Devvit Web).

| | |
|---|---|
| Source repo | https://github.com/edycutjong/semalam |
| Source commit | `fad2f2b6fca3d1921fdd8be651d70cd2b630354b` (2026-11-12) |
| Licence | MIT, "Copyright (c) 2026 Edy Cu Tjong" (same author; `LICENSE` copied unchanged) |
| Copied by | copy, never symlink; the engine files below are byte-identical to the source except import paths |

## What was copied (the engine)

| Source | Here | Change |
|---|---|---|
| `packages/sim/src/index.ts` | `src/shared/sim/index.ts` | one import path (`@semalam/policy` → `../policy/index.ts`); `SIM_VERSION` stays `semalam-sim/1` |
| `packages/sim/src/house.ts` | `src/shared/sim/house.ts` | two import paths |
| `house/house-set.json` | `src/shared/sim/house-set.json` | none (byte-identical; `HOUSE_SET_HASH` unchanged) |
| `packages/policy/src/index.ts` | `src/shared/policy/index.ts` | none (byte-identical) |
| `packages/sim/src/round.ts` `policySetHash()` | `src/shared/night.ts` | re-implemented (same ABI encoding): `round.ts` imports the drand beacon, which the port drops |

Added beside the engine, never inside it: `src/shared/sim/house-names.ts` (display names for the 30 house stalls; their
ids and policies are untouched), `src/shared/night.ts` (Reddit identities, the 08:00 UTC nightly clock, the four
market tickets mapped onto Semalam's own presets) and `src/shared/tables.ts` (tonight's market: one of seven weekday
payoff tables). The tables reach the engine through `run()`'s existing `payoff` option, so `sim/index.ts` is unchanged;
Semalam’s game never passed that option (only its tuning and playtest scripts, `scripts/sim/tune.ts` and `scripts/playtest/seeds.ts`, did), and Night Market passes it every night.

Carried over outside the engine, the look: `src/client/tokens.css` reuses Semalam's palette (from
`apps/web/app/globals.css`) and its three fonts (Bungee, Atkinson Hyperlegible, Martian Mono, from
`apps/web/app/layout.tsx`), bundled here with @fontsource instead of next/font. Test helpers copied beside the suites:
`src/shared/__tests__/opts.ts` (byte-identical), `fixture.ts` and `golden-cli.ts` (import paths only). The
practice-night history keeps Semalam's `MAX_VARIANTS` of 3 (`src/client/game.tsx`). The paper tickets, stamps and
petromax lamps follow Semalam's look but are new code.

## Tests carried over

The source states sim 48 + policy 25 = 73 tests. 33 run here unchanged except imports (`node:test` → `vitest`) in
`src/shared/__tests__/`; the other 40 test code this port removes:

| Source suite | Source tests | Here | Dropped because |
|---|---|---|---|
| `sim/test/sim.test.ts` | 8 | 8 | — |
| `sim/test/vectors.test.ts` | 6 | 6 | — |
| `sim/test/cov-sim.test.ts` | 20 | 12 | 8 cover `round.ts` (chain commit selection, tlock decryption) |
| `sim/test/rules.test.ts` | 4 | 3 | 1 replays golden on-chain rounds through the drand beacon |
| `sim/test/pins.test.ts` | 2 | 1 | 1 reads the Solidity deploy script |
| `sim/test/round.test.ts` | 8 | 0 | all 8 test the chain/beacon round clock |
| `policy/test/policy.test.ts` | 9 | 3 | 6 test the LLM orders compiler |
| `policy/test/cov-compile.test.ts` | 16 | 0 | all 16 test the LLM orders compiler |

The golden vectors (`fixtures/golden/vectors.json`, copied) still pass: the ported engine produces the same hashes
as the original.

## What was removed (half of the significant update)

- `contracts/` (Solidity commit/reveal + results), `packages/beacon` (drand randomness), `scripts/settle`, the token.
- `packages/policy/src/compile.ts`: the LLM that turned free-text orders into a policy. Players now pick one of four
  tickets and edit up to three rules: no model in the product.
- `packages/cli`, and the web app's wallet, relay, scrimmage and verify paths.

## What was added (the other half: the Reddit layer)

**Status, 28 Nov 2026:** the Reddit layer below is written and covered by vitest against in-memory stand-ins for
Devvit's Redis and Reddit APIs (`src/server/__tests__/`). The (unpublished) app has been uploaded and installed in a
playtest subreddit, where the scheduler settled Nights 2 to 8 on its own (29 Nov to 5 Dec 2026, `evidence/live-settles-2026-12-05.txt`, 0 redditors on those nights); a recorded end-to-end walk of the live post has **not** been done yet. This file is updated when it has.

- A Devvit Web app (`devvit.json`): one interactive post per night, a launch card in the feed, and an expanded view:
  last night's replay with who robbed you, a practice night on last night's real market with a one-rule what-if, four
  preset tickets, then rule chips up to three rules in total, and seal / keep / close. At install the app runs Night 0, a house-only rehearsal,
  so the first post already has a night to replay.
- Nightly settle on the Devvit scheduler (`src/server/market.ts`): each night closes at 08:00 UTC by the app's own clock;
  a `0 8 * * *` cron plus a 15-minute catch-up settle any night that is past its close,
  Redis storage of seals, fields, results, leaderboards and streaks, and one new post per night created by the app.
- Reddit identity: a player's stall id is derived from their Reddit user id (`src/shared/night.ts` `playerId`); the
  awning shows their username. Usernames never enter a hash.
- Randomness: in place of the drand beacon, the app generates a 32-byte seed when a night opens and stores its
  keccak256 commitment with the night; the seed is revealed once the night closes. This is an operator seed with a
  published commitment, not third-party randomness like drand. `GET /api/night/:n` serves a closed night's field,
  revealed seed and result; running the copied engine on them reproduces the stored result hash (`verifyNight` in
  `src/server/market.ts`, checked by the tests). The expanded view re-runs last night from the served field and seed and
  checks the stored result hash ("✓ matches" under "How do I know it's fair?").
