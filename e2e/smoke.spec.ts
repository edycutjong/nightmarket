// Smoke: both surfaces load with no keys and no errors, with the metadata a shared link needs.
import { expect, test } from "@playwright/test";
import { HARNESS, SITE, trackErrors, viewAs } from "./helpers";

test("landing page loads with its headline, title and social card", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto(`${SITE}/`);
  await expect(page).toHaveTitle(/Semalam: Night Market/);
  await expect(page.locator("h1")).toContainText("who robbed you");
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute("content", /og-image\.png/);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", /300 turns/);
  expect(errors).toEqual([]);
});

test("pitch deck loads", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto(`${SITE}/deck/`);
  await expect(page).toHaveTitle(/pitch deck/);
  expect(errors).toEqual([]);
});

test("landing page links to the app, the repo and the declared port source", async ({ page }) => {
  await page.goto(`${SITE}/`);
  for (const href of ["https://developers.reddit.com/apps/semalam-market", "https://github.com/edycutjong/nightmarket", "https://github.com/edycutjong/semalam"])
    await expect(page.locator(`a[href="${href}"]`).first()).toBeAttached();
});

test("game webview (local preview harness) opens on last night's replay for a logged-out viewer", async ({ page }) => {
  const errors = trackErrors(page);
  await viewAs(page, "-");
  await page.goto(`${HARNESS}/game.html`);
  await expect(page.getByRole("heading", { name: /night \d+/i }).first()).toBeVisible();
  expect(errors).toEqual([]);
});
