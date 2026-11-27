import { describe, expect, test } from "vitest";
import { houseField, runNight } from "../night.ts";
import { TABLES, WEEKDAY_TABLE, asTableId, payoffOf, tableIdFor, tableLabel, tableLine, tableTail, type TableId } from "../tables.ts";

const SEED = `0x${"cd".repeat(32)}` as const;

describe("tonight's market tables (N1)", () => {
  test("seven weekdays map to seven distinct, known tables; the weekday is the close's UTC day", () => {
    expect(new Set(WEEKDAY_TABLE).size).toBe(7);
    for (const id of WEEKDAY_TABLE) expect(TABLES[id]).toBeTruthy();
    // 2026-11-28 08:00 UTC is a Saturday, 2026-11-29 a Sunday, 2026-11-30 a Monday
    expect(tableIdFor(Date.UTC(2026, 10, 28, 8))).toBe(WEEKDAY_TABLE[6]);
    expect(tableIdFor(Date.UTC(2026, 10, 29, 8))).toBe(WEEKDAY_TABLE[0]);
    expect(tableIdFor(Date.UTC(2026, 10, 30, 8))).toBe("base");
  });
  test("base = the engine's frozen payoff (same hash with and without the option); an unknown id falls back to base", () => {
    const f = houseField();
    expect(runNight(1, SEED, f, Date.now, false, "base").result.resultHash).toBe(runNight(1, SEED, f).result.resultHash);
    expect(asTableId("nonsense")).toBe("base");
    expect(payoffOf(undefined)).toBeUndefined();
  });
  test("every non-base table changes the night, is deterministic, and reads as one honest line", () => {
    const f = houseField();
    const base = runNight(1, SEED, f).result.resultHash;
    for (const id of Object.keys(TABLES).filter((k) => k !== "base") as TableId[]) {
      const a = runNight(1, SEED, f, Date.now, false, id).result.resultHash;
      expect(a).not.toBe(base);
      expect(a).toBe(runNight(1, SEED, f, Date.now, false, id).result.resultHash);
      expect(tableLabel(id)).toMatch(/^[A-Z ]+$/);
      expect(tableTail(id)).toMatch(/^[a-z ,]+$/);
      expect(tableLine(id)).toBe(`${tableLabel(id)} · ${tableTail(id)}`);
    }
  });
});
