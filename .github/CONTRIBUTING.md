# Contributing

Thanks for your interest in improving Semalam: Night Market! 🏮

## Getting Started
1. Fork the repo and branch from `main`: `git checkout -b feat/your-feature`
2. Install dependencies: `npm install` (Node 22.12+ or 20.19+)
3. No keys are needed (see `.env.example`). Build and preview the webview locally:
   `npm run build && npx tsx scripts/preview.ts` → http://localhost:5180/game.html
   (local preview harness: the real market code on an in-memory Redis with a simulated Reddit API)
4. To run it on Reddit: `npx devvit login`, then `npm run dev` (playtest) in your own test subreddit.

## Before You Open a PR
- `npm run ci` passes (audit, lint, typecheck, tests with coverage, build).
- `npm run site:build && npm run e2e` passes (Playwright).
- Add or update tests for any behavior change. Name a regression test after the defect it pins.
- Never change the engine's payoffs without bumping `SIM_VERSION` and the pinned golden hash together.
- Keep commits conventional (`feat:`, `fix:`, `docs:`, `chore:`): releases are versioned from them.

## Reporting Bugs / Requesting Features
Open an issue using the provided templates. Include repro steps, expected vs.
actual behavior, and environment details.
