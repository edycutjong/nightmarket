// Tonight's market (N1) tuning bar: for each of the 7 tables, over 48 seeds with the 30 house stalls + the 4 tickets,
// a PURE-action stall (no rules, opening = default) wins at most 1 of 48 nights. Also reports who wins, as a distribution.
// Writes evidence/market-tables.json.
import { writeFileSync, mkdirSync } from "node:fs";
import { keccak256, toBytes } from "viem";
import { houseField, runNight, playerId, type FieldStall } from "../src/shared/night.ts";
import { PRESETS, Policy } from "../src/shared/policy/index.ts";
import { TABLES, type TableId } from "../src/shared/tables.ts";
import { houseAgents } from "../src/shared/sim/house.ts";

const stall = (k: string): FieldStall => ({ id: playerId(`t2_preset_${k}`), policy: Policy.parse({ ...PRESETS.find((p) => p.name === k)!, name: k }), label: k, house: false, carried: false, sealedNight: 1, sealedAt: 0, userId: `t2_preset_${k}` });
const presetNames = PRESETS.map((p) => p.name);
const field: FieldStall[] = [...presetNames.map(stall), ...houseField()];
const isPure = (p: Policy) => p.rules.length === 0 && p.opening === p.default;
const pure = new Set([...houseAgents().filter((a) => isPure(a.policy)).map((a) => a.id.toLowerCase()), ...field.filter((f) => !f.house && isPure(f.policy)).map((f) => f.id.toLowerCase())]);
const names = new Map<string, string>([...presetNames.map((k) => [playerId(`t2_preset_${k}`).toLowerCase(), k] as const), ...houseAgents().map((a, i) => [a.id.toLowerCase(), `house-${String(i + 1).padStart(2, "0")}`] as const)]);

const tables: Record<string, unknown> = {};
let allPass = true;
const heldOutWins: Record<string, number> = {};
for (const id of Object.keys(TABLES) as TableId[]) {
  let ho = 0;
  for (let i = 0; i < 48; i++) {
    const o = runNight(i + 1, keccak256(toBytes(`nightmarket-tables-held-out:${i}`)), field, Date.now, false, id);
    if (pure.has(o.result.ranking[0].id.toLowerCase())) ho++;
  }
  heldOutWins[id] = ho;
  let pureWins = 0;
  const wins: Record<string, number> = {};
  for (let i = 0; i < 48; i++) {
    const o = runNight(i + 1, keccak256(toBytes(`nightmarket-tables:${i}`)), field, Date.now, false, id);
    const w = o.result.ranking[0].id.toLowerCase();
    if (pure.has(w)) pureWins++;
    const nm = names.get(w) ?? w;
    wins[nm] = (wins[nm] ?? 0) + 1;
  }
  const pass = pureWins <= 1;
  allPass &&= pass;
  tables[id] = { label: TABLES[id].label, line: TABLES[id].line, pure_action_wins_of_48: pureWins, held_out_pure_action_wins_of_48: heldOutWins[id], pass, winners: Object.fromEntries(Object.entries(wins).sort((a, b) => b[1] - a[1])), distinct_winners: Object.keys(wins).length };
}
const tuning = "Draft tables failed the bar (harvest 5, festival 3, payday 2, sale 2, quiet 2 of 48; base 1). Revised by trying a fixed short list of smaller variants per table on the same 48 derived seeds and keeping the first that passed: harvest [3,2,4,-2], festival [2,2,6,-3], payday [4,-4,7,-1], sale = harvest GATHER row + festival SHARE row, quiet = STEAL row [3,-2,5,-1] only. Selection on these 48 seeds is disclosed; the bar is a tuning screen, not a held-out claim. Round 2 (QA found Haggler top-3 on 27/48 selection seeds under harvest and sale, over the 24 bar used for tickets): harvest and sale GATHER row changed to [2,3,4,-2] (sale keeps SHARE [2,2,6,-3]); chosen by pure wins <= 1 on selection and Haggler/tickets <= 24 on both seed sets. Held-out pure-action wins are reported per table and are 1-3 of 48 (selection 1 each): the screen overfits a little, say so. The base table is the frozen engine PAYOFF (1/48 here, matching its own record).";
const report = { tuning, what: "tonight's market tables (N1): pure-action wins over 48 seeds, 30 house + the 8 SEMALAM presets", bar: "pure-action stall wins at most 1 of 48 nights, per table", pass: allPass, tables, at: new Date().toISOString() };
mkdirSync("evidence", { recursive: true });
writeFileSync("evidence/market-tables.json", JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, [(v as { pure_action_wins_of_48: number }).pure_action_wins_of_48, (v as { distinct_winners: number }).distinct_winners]]))), "allPass", allPass);
