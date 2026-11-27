import { describe, expect, it } from "vitest";
import { humanError } from "../api.ts";

describe("humanError", () => {
  const fb = "Your stall could not be sealed";
  it("falls back when there is no message", () => expect(humanError(undefined, fb)).toBe(fb));
  it("never shows a raw JS/network error", () => {
    expect(humanError("TypeError: Failed to fetch", fb)).toContain("check your connection");
    expect(humanError("Error: boom", fb)).toContain(fb);
    expect(humanError("500", fb)).toContain(fb);
  });
  it("passes a short server sentence through", () => expect(humanError("the night is closed for sealing", fb)).toBe("the night is closed for sealing"));
  it("drops a single token or a very long message", () => {
    expect(humanError("EINVAL", fb)).toBe(fb);
    expect(humanError("x ".repeat(80), fb)).toBe(fb);
  });
});

describe("a2a r03: honest copy when the settle runs late, no zod text in toasts", () => {
  const fb = "Your stall could not be sealed";
  it("a zod 'invalid policy' message becomes the fallback", () => expect(humanError("invalid policy: Too big: expected array", fb)).toBe(fb));
  it("results-by never shows a time that has already passed", async () => {
    const { resultsBy } = await import("../api.ts");
    const close = Date.UTC(2026, 11, 9, 8);
    expect(resultsBy(close, close + 5 * 60_000)).toMatch(/^results by \d/);
    expect(resultsBy(close, close + 15 * 60_000)).toBe("results any minute now");
    expect(resultsBy(close, close + 60 * 60_000)).toBe("results any minute now");
    expect(resultsBy(close, close + 2 * 3_600_000)).toBe("results are running late"); // never a promise that stays on screen for days
    expect(resultsBy(close, close + 3 * 86_400_000)).toBe("results are running late");
    expect(resultsBy(null, close)).toBe("results soon");
  });
});

describe("a2a r04: our own transport strings never reach a toast", () => {
  const fb = "Your stall could not be sealed";
  it.each(["/api/seal 500", "init 500", "night 403", "suggest 503"])("%s becomes the fallback", (e) => {
    expect(humanError(e, fb)).toContain(fb);
    expect(humanError(e, fb)).not.toContain(e);
  });
  it("a server sentence that merely contains a number still passes", () => expect(humanError("Night 12 is still open", fb)).toBe("Night 12 is still open"));
});

describe("a2a r03/r04: a busy server chip falls back to the webview's own search", () => {
  it("getSuggest rejects on 503 (loadSuggestion's .catch then runs the Worker search)", async () => {
    const { getSuggest } = await import("../api.ts");
    const real = globalThis.fetch;
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: "busy" }), { status: 503 })) as typeof fetch;
    try {
      await expect(getSuggest("haggler", 1)).rejects.toThrow("busy");
    } finally {
      globalThis.fetch = real;
    }
  });
});

describe("humanErrorBeside: an error line next to its own retry button", () => {
  it("drops the tap-again hint and the closing period", async () => {
    const { humanErrorBeside } = await import("../api.ts");
    expect(humanErrorBeside("night 500", "Last night's replay could not load just now")).toBe("Last night's replay could not load just now");
    expect(humanErrorBeside("night still open", "x")).toBe("night still open");
  });
});
