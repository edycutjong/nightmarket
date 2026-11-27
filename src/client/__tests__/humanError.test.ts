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
