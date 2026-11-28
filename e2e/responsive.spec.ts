// Layout at phone, tablet and desktop widths: no horizontal overflow, tappable controls.
import { expect, test } from "@playwright/test";
import { HARNESS, SITE, viewAs } from "./helpers";

const WIDTHS = [
  { name: "mobile", width: 375, height: 812 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "desktop", width: 1440, height: 900 },
];

for (const vp of WIDTHS) {
  test(`landing page at ${vp.width}px: no horizontal overflow, headline fits`, async ({ page }) => {
    await page.setViewportSize(vp);
    await page.goto(`${SITE}/`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    const h1 = await page.locator("h1").boundingBox();
    expect(h1).not.toBeNull();
    expect(h1!.x).toBeGreaterThanOrEqual(0);
    expect(h1!.x + h1!.width).toBeLessThanOrEqual(vp.width + 1);
  });

  test(`game webview at ${vp.width}px: no horizontal overflow, ticket buttons ≥ 36 px tall`, async ({ page }) => {
    await page.setViewportSize(vp);
    await viewAs(page, `e2e_resp_${vp.name}`);
    await page.goto(`${HARNESS}/game.html`);
    await page.getByRole("button", { name: /^skip$/i }).click();
    const tickets = page.getByRole("button", { name: /Haggler|Steady Hand|Pickpocket|Tit for Tat/ });
    await expect(tickets.first()).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    for (let i = 0; i < (await tickets.count()); i++) {
      const box = await tickets.nth(i).boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(36);
    }
  });
}
