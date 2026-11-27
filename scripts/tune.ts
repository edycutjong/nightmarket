// Preset balance (spec M6): the four market tickets against the 30 house stalls, 48 selection seeds + 48 held-out seeds.
// Bar: no preset finishes top-3 on more than 24 of 48 seeds. Reported as distributions, never hand-tuned.
// Writes evidence/preset-balance.json. Seeds are derived (keccak256 of a label), not chosen.
import { writeFileSync, mkdirSync } from "node:fs";
import { keccak256, toBytes } from "viem";
import { houseField, presetPolicy, PRESET_KEYS, runNight, playerId, type FieldStall, type PresetKey } from "../src/shared/night.ts";

const ids = Object.fromEntries(PRESET_KEYS.map((k) => [k, playerId(`t2_preset_${k}`)])) as Record<PresetKey, string>;
const field: FieldStall[] = [
  ...PRESET_KEYS.map((k) => ({ id: ids[k] as FieldStall["id"], policy: presetPolicy(k), label: k, house: false, carried: false, sealedNight: 1, sealedAt: 0, userId: `t2_preset_${k}` })),
  ...houseField(),
];

import { TABLES, type TableId } from "../src/shared/tables.ts";

function runSet(setName: string, tableId?: string): Record<string, unknown> {
  const per: Record<PresetKey, { top3: number; ranks: number[] }> = Object.fromEntries(PRESET_KEYS.map((k) => [k, { top3: 0, ranks: [] as number[] }])) as never;
  for (let i = 0; i < 48; i++) {
    const seed = keccak256(toBytes(`nightmarket-balance:${setName}:${i}`));
    const o = runNight(i + 1, seed, field, Date.now, false, tableId);
    const order = o.result.ranking.map((s) => s.id.toLowerCase());
    for (const k of PRESET_KEYS) {
      const rank = order.indexOf(ids[k].toLowerCase()) + 1;
      per[k].ranks.push(rank);
      if (rank <= 3) per[k].top3++;
    }
  }
  const out: Record<string, unknown> = {};
  for (const k of PRESET_KEYS) {
    const r = [...per[k].ranks].sort((a, b) => a - b);
    out[k] = { top3_of_48: per[k].top3, median_rank: r[24], best: r[0], worst: r[47], mean_rank: Number((r.reduce((a, b) => a + b, 0) / 48).toFixed(1)) };
  }
  return out;
}

const selection = runSet("selection");
const heldOut = runSet("held-out");
// Tonight's market (N1): the same four tickets on each weekday table. The M6 bar is judged on the base table (spec); the other six
// are REPORTED as distributions (these tables were tuned for pure-action wins only, not for ticket balance).
const perTable: Record<string, unknown> = {};
let worstTop3 = 0;
for (const id of Object.keys(TABLES) as TableId[]) {
  const sel = runSet("selection", id);
  const ho = runSet("held-out", id);
  perTable[id] = { selection: sel, held_out: ho };
  for (const v of [...Object.values(sel), ...Object.values(ho)]) worstTop3 = Math.max(worstTop3, (v as { top3_of_48: number }).top3_of_48);
}
const bar = 24;
const pass = [selection, heldOut].every((s) => Object.values(s).every((v) => (v as { top3_of_48: number }).top3_of_48 <= bar));
const swapLog = "First run used thief-hunter as the 4th ticket (Night Watch): top-3 on 25/48 selection and 27/48 held-out seeds, over the 24 bar. Swapped, per seed-data.md, for the SEMALAM preset tit-for-tat (see the distributions below; night-nurse, copy-the-winner, late-bloomer also cleared the bar). Rules of every preset unchanged from SEMALAM; no seed or payoff was tuned.";
const report = { what: "preset balance: 4 presets + 30 house, 48 seeds per set, field size 34", bar: `no preset top-3 on more than ${bar} of 48 seeds`, pass, swap_log: swapLog, selection, held_out: heldOut, per_table_note: "the bar is judged on base (spec); non-base tables are distributions", per_table_worst_top3_of_48: worstTop3, per_table: perTable, at: new Date().toISOString() };
mkdirSync("evidence", { recursive: true });
writeFileSync("evidence/preset-balance.json", JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 1));
