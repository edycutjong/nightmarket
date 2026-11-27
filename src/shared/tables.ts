// Tonight's market (N1): one of seven payoff tables by the UTC weekday of the night's close. Every table keeps the
// frozen engine, the frozen house set and the same four actions; only the payoff matrix differs, passed through run()'s
// `payoff` option. `base` is the engine's frozen PAYOFF (undefined = engine default). Rows = my action, columns = theirs,
// order GATHER, GUARD, SHARE, STEAL. Each table is measured in scripts/tables.ts → evidence/market-tables.json.
import { PAYOFF } from "./sim/index.ts";

export type TableId = "base" | "harvest" | "watch" | "festival" | "payday" | "sale" | "quiet";
type Matrix = readonly (readonly number[])[];

export const TABLES: Record<TableId, { label: string; line: string; payoff: Matrix | undefined }> = {
  base: { label: "OPENING BELL", line: "the usual market", payoff: undefined },
  harvest: { label: "HARVEST", line: "gathering pays more", payoff: [[2, 3, 4, -2], PAYOFF[1], PAYOFF[2], PAYOFF[3]] },
  watch: { label: "NIGHT WATCH", line: "guards get paid", payoff: [PAYOFF[0], [2, 2, 3, 4], PAYOFF[2], PAYOFF[3]] },
  festival: { label: "FESTIVAL", line: "sharing pays more", payoff: [PAYOFF[0], PAYOFF[1], [2, 2, 6, -3], PAYOFF[3]] },
  payday: { label: "PAYDAY", line: "thieves smell money", payoff: [PAYOFF[0], PAYOFF[1], PAYOFF[2], [4, -4, 7, -1]] },
  sale: { label: "LANTERN SALE", line: "gathering and sharing both pay more", payoff: [[2, 3, 4, -2], PAYOFF[1], [2, 2, 6, -3], PAYOFF[3]] },
  quiet: { label: "QUIET NIGHT", line: "thefts pay less", payoff: [PAYOFF[0], PAYOFF[1], PAYOFF[2], [3, -2, 5, -1]] },
};

/** Index = new Date(closeMs).getUTCDay(): Sun … Sat. */
export const WEEKDAY_TABLE: TableId[] = ["quiet", "base", "harvest", "watch", "festival", "payday", "sale"];

export const tableIdFor = (closesAtMs: number): TableId => WEEKDAY_TABLE[new Date(closesAtMs).getUTCDay()];
export const asTableId = (s: string | undefined): TableId => (s && s in TABLES ? (s as TableId) : "base");
export const payoffOf = (id: string | undefined): Matrix | undefined => TABLES[asTableId(id)].payoff;
export const tableLabel = (id: string | undefined): string => TABLES[asTableId(id)].label;
export const tableTail = (id: string | undefined): string => TABLES[asTableId(id)].line;
export const tableLine = (id: string | undefined): string => {
  const t = TABLES[asTableId(id)];
  return `${t.label} · ${t.line}`;
};
