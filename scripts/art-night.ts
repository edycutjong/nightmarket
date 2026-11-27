// The night the marketing art depicts (icon, README hero, Devpost images). Every number drawn on those images comes from
// this file's output, evidence/art-night.json — a real run of the ported engine, never a typed-in figure.
// Field: the 30 frozen house stalls + one practice stall lettered YOU, the same shape a first-night player sees.
// Selection (disclosed): the art needs a night where a stall robs you, so we walk the presets in order and seeds
// keccak256("nightmarket:art:<i>") for i = 0.. and keep the FIRST night where a house stall robbed you and you finished
// in the top third. Tried nights are counted in the output so the pick is auditable.
//   npx tsx scripts/art-night.ts
import { writeFileSync, mkdirSync } from "node:fs";
import { keccak256, toBytes, type Hex } from "viem";
import { houseField, presetPolicy, PRESET_KEYS, SIM_VERSION, HOUSE_SET_HASH, type PublicStall } from "../src/shared/night.ts";
import { practiceField, storyOf, traceNight, robberLine } from "../src/shared/story.ts";

const NIGHT = 1;
const MAX_SEEDS = 40;
let tried = 0;
let pick: Record<string, unknown> | null = null;

outer: for (const preset of PRESET_KEYS) {
  for (let i = 0; i < MAX_SEEDS; i++) {
    const seed = keccak256(toBytes(`nightmarket:art:${i}`)) as Hex;
    const { field, id } = practiceField(houseField() as PublicStall[], NIGHT - 1, presetPolicy(preset));
    const res = traceNight(NIGHT, seed, field);
    const s = storyOf(res, field, id);
    tried++;
    const r = s.topRobber;
    if (!r || s.rank > Math.ceil(s.fieldSize / 3)) continue;
    // the lamp row the art draws: each stall's final coins in field order, so lamp brightness is the engine's, not ours
    const last = res.trace!.at(-1)!;
    const coins = res.field.map((a, k) => ({ label: field.find((f) => f.id.toLowerCase() === a.id.toLowerCase())?.label ?? "?", coins: last.coins[k] }));
    pick = {
      what: "the night the marketing art depicts: 30 house stalls + one practice stall lettered YOU",
      selection: `first night (presets in PRESET_KEYS order, seeds keccak256("nightmarket:art:<i>") i=0..${MAX_SEEDS - 1}) where a house stall robbed YOU and YOU finished in the top third`,
      tried,
      night: NIGHT,
      seed,
      preset,
      simVersion: SIM_VERSION,
      houseSetHash: HOUSE_SET_HASH,
      turns: s.coinLine.length,
      rank: s.rank,
      fieldSize: s.fieldSize,
      coins: s.coins,
      topRobber: { label: r.label, worstTurn: r.worstTurn, worstCoins: r.worstCoins, count: r.count, coins: r.coins },
      robbedBy: s.robbedBy.map((e) => ({ label: e.label, count: e.count, coins: e.coins, worstTurn: e.worstTurn })),
      caption: robberLine(s),
      thiefSharePct: Math.round(s.thiefShare * 100),
      coinLineEvery25: s.coinLine.filter((_, t) => (t + 1) % 25 === 0),
      finalCoinsInFieldOrder: coins,
      resultHash: s.resultHash,
    };
    break outer;
  }
}
if (!pick) throw new Error(`no qualifying night in ${tried} tries — widen MAX_SEEDS, never type a number in`);
mkdirSync(new URL("../evidence/", import.meta.url), { recursive: true });
writeFileSync(new URL("../evidence/art-night.json", import.meta.url), JSON.stringify(pick, null, 1) + "\n");
console.log(JSON.stringify({ ...pick, finalCoinsInFieldOrder: `${(pick.finalCoinsInFieldOrder as unknown[]).length} stalls` }, null, 1));
