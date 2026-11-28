import { defineConfig, devices } from "@playwright/test";

// Two local surfaces, no Reddit and no credentials:
//  - the landing page + deck (site/), served by `vite preview` on :4321
//  - the game webview (dist/client) on the LOCAL PREVIEW HARNESS (scripts/preview.ts, :5180): the real market code on an
//    in-memory Redis with a simulated Reddit API. It is not the Reddit runtime (no Devvit context, flair or redditors).
// The harness keeps one in-memory market and one current viewer, so the suites run serially.
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [["html", { open: "never" }], ["list"]] : "list",
  use: {
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile-chrome", use: { ...devices["Pixel 7"] } },
  ],
  webServer: [
    {
      command: "npm run site:preview",
      url: "http://localhost:4321/",
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command: "npx tsx scripts/preview.ts 5180",
      url: "http://localhost:5180/game.html",
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
});
