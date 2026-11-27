import { describe, expect, it } from "vitest";
import { awningLabels, AWNING_VISIBLE } from "../awning.ts";
import { houseField } from "../night.ts";

const vis = (t: string) => (t.length > AWNING_VISIBLE ? t.slice(0, AWNING_VISIBLE) : t).toUpperCase();

describe("awning labels (M8)", () => {
  it("redditors are lettered with the bare username; house stalls in full", () => {
    const out = awningLabels([{ label: "u/ana", house: false }, ...houseField().slice(0, 3)]);
    expect(out[0]).toBe("ana");
    expect(out.slice(1)).toEqual(houseField().slice(0, 3).map((h) => h.label));
  });

  it("every house name fits the 320 px awning in full (≤ 16 chars, measured 15 visible at 128 px)", () => {
    for (const h of houseField()) expect(h.label.length).toBeLessThanOrEqual(16);
  });

  it("two long names that start alike get distinct visible text", () => {
    const stalls = ["u/lanternkeeper_2042", "u/lanternkeeper_1999", "u/lanternkeeper_2042x", "u/bob"].map((label) => ({ label, house: false }));
    const out = awningLabels(stalls);
    expect(new Set(out.map(vis)).size).toBe(out.length);
    expect(out[0]).toBe("lanternke…42"); // 12 visible: 9 + … + 2
    expect(out[3]).toBe("bob");
  });

  it("a whole street stays unique", () => {
    const stalls = [...Array.from({ length: 40 }, (_, i) => ({ label: `u/nightmarketfan${String(i).padStart(4, "0")}`, house: false })), ...houseField()];
    const out = awningLabels(stalls);
    expect(new Set(out.map(vis)).size).toBe(out.length);
  });
});
