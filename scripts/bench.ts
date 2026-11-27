// Settle timing for the ported engine on this machine: field = k redditors (the 4 presets, round-robin) + 30 house.
// Writes evidence/bench-engine.json. A desktop Node number is a proxy for the Devvit server, never the phone.
import { writeFileSync, mkdirSync } from "node:fs";
import { cpus } from "node:os";
import { houseField, presetPolicy, PRESET_KEYS, runNight, playerId, type FieldStall } from "../src/shared/night.ts";

const sizes = [1, 31, 200];
const reps = 15;
const out: Record<string, unknown>[] = [];
for (const k of sizes) {
  const field: FieldStall[] = [
    ...Array.from({ length: k }, (_, i) => ({
      id: playerId(`t2_bench${i}`), policy: presetPolicy(PRESET_KEYS[i % 4]), label: `u/bench${i}`, house: false, carried: false, sealedNight: 1, sealedAt: 0, userId: `t2_bench${i}`,
    })),
    ...houseField(),
  ];
  const ms: number[] = [];
  let hash = "";
  for (let r = 0; r < reps; r++) {
    const o = runNight(1, `0x${"ab".repeat(32)}`, field, () => performance.now());
    ms.push(o.settleMs);
    if (hash && hash !== o.result.resultHash) throw new Error("non-deterministic");
    hash = o.result.resultHash;
  }
  ms.sort((a, b) => a - b);
  const q = (p: number) => Number(ms[Math.min(ms.length - 1, Math.floor(p * ms.length))].toFixed(2));
  out.push({ stalls: k + 30, redditors: k, reps, p50_ms: q(0.5), p95_ms: q(0.95), resultHash: hash });
}
const report = { what: "runNight() 300 turns, ported semalam-sim/1", node: process.version, cpu: cpus()[0]?.model, at: new Date().toISOString(), results: out };
mkdirSync("evidence", { recursive: true });
writeFileSync("evidence/bench-engine.json", JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(out));
