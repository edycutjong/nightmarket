// The core loop on the local preview harness (real market code, in-memory Redis, simulated Reddit API):
// last night's replay → pick a ticket → instant practice night → seal for tonight → sealed card.
import { expect, test } from "@playwright/test";
import { HARNESS, trackErrors, viewAs } from "./helpers";

test("pick a ticket, run the practice night, seal it", async ({ page }, info) => {
  const errors = trackErrors(page);
  const name = `e2e_${info.project.name.replace(/\W/g, "_")}_${Date.now() % 1e8}`;
  await viewAs(page, name);
  await page.goto(`${HARNESS}/game.html`);

  // last night's replay plays first; the player can skip straight to the ticket rail
  await page.getByRole("button", { name: /^skip$/i }).click();
  await expect(page.getByRole("heading", { name: /pick a ticket/i })).toBeVisible();

  // a ticket starts an instant practice night on last night's real market
  await page.getByRole("button", { name: /Haggler/ }).click();
  await expect(page.getByText(/practice · haggler/i)).toBeVisible();
  await page.getByRole("button", { name: /skip to the result/i }).click();

  // seal it for tonight
  const sealBtn = page.getByRole("button", { name: /seal for night \d+/i });
  await expect(sealBtn).toBeVisible();
  await sealBtn.click();
  await expect(page.getByText(/sealed · night \d+/i)).toBeVisible();
  await expect(page.getByText(new RegExp(`^${name}$`, "i"))).toBeVisible();
  await expect(page.getByText(/night streak/i)).toBeVisible();
  await expect(page.getByRole("button", { name: /close my stall/i })).toBeVisible();
  expect(errors).toEqual([]);
});

test("the harness API refuses a logged-out seal", async ({ request }) => {
  await request.get(`${HARNESS}/__as/-`);
  const r = await request.post(`${HARNESS}/api/seal`, { data: { preset: "haggler" } });
  expect(r.status()).toBe(401);
});
