import { describe, expect, it } from "vitest";
import { canopyRows } from "../ui.tsx";

describe("lamp canopy rows", () => {
  it("strings every stall exactly once, ≤ 14 lamps a row up to 56 stalls, never more than 4 rows", () => {
    for (let n = 1; n <= 230; n++) {
      const rows = canopyRows(n);
      expect(rows.reduce((a, b) => a + b, 0)).toBe(n);
      expect(rows.length).toBeLessThanOrEqual(4);
      if (n <= 56) expect(Math.max(...rows)).toBeLessThanOrEqual(14);
      expect(rows.every((r) => r > 0)).toBe(true);
    }
  });
  it("balances the rows: a 41-stall night hangs as 14 · 14 · 13", () => {
    expect(canopyRows(41)).toEqual([14, 14, 13]);
    expect(canopyRows(31)).toEqual([11, 11, 9]);
    expect(canopyRows(14)).toEqual([14]);
  });
});
