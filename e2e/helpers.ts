import type { Page } from "@playwright/test";

export const SITE = "http://localhost:4321";
export const HARNESS = "http://localhost:5180";

/** Switch the local preview harness's viewer (t2_<name>); "-" = logged out. */
export async function viewAs(page: Page, name: string) {
  const r = await page.request.get(`${HARNESS}/__as/${encodeURIComponent(name)}`);
  if (!r.ok()) throw new Error(`viewer switch failed: ${r.status()}`);
}

/** Collect uncaught page errors and console errors for the whole test. */
export function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  return errors;
}
