// A17, A18 (COPY_LEADER), replay keyframes — rule-level vectors on traced nights.
import { test } from "vitest";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PRESETS, Policy, policyHash } from "../policy/index.ts";
import type { Hex } from "viem";
import { policySetHash } from "../night.ts";
import { run, replayOf, ACTS, OPENING_TURNS, points, type Agent } from "../sim/index.ts";
import { houseAgents, HOUSE_SET_HASH } from "../sim/house.ts";
import { field, RANDOMNESS } from "./fixture.ts";
import { OPTS } from "./opts.ts";

const nurse = PRESETS.find((p) => p.name === "night-nurse")!;
const copy = PRESETS.find((p) => p.name === "copy-the-winner")!;

function copyLeaderCheck(res: ReturnType<typeof run>) {
  const tr = res.trace!;
  let copied = 0, led = 0;
  res.field.forEach((a, i) => {
    const usesCopy = (t: number) => (t <= OPENING_TURNS ? a.policy.opening : a.policy.rules.length === 0 ? a.policy.default : null) === "COPY_LEADER";
    for (let t = 1; t <= tr.length; t++) {
      if (!usesCopy(t)) continue;
      const got = ACTS[tr[t - 1].act[i]];
      if (t === 1) { assert.equal(got, "GATHER", `agent ${i} turn 1`); continue; }
      const prev = tr[t - 2];
      const leader = prev.rank.indexOf(1);
      if (leader === i) {
        led++;
        assert.equal(got, a.policy.default === "COPY_LEADER" ? "GATHER" : a.policy.default);
      } else {
        copied++;
        const leaderResolved = prev.partner[leader] < 0 ? "GATHER" : ACTS[prev.act[leader]];
        assert.equal(got, leaderResolved, `agent ${i} turn ${t} copies leader ${leader}`);
      }
    }
  });
  return { copied, led };
}

test("COPY_LEADER = GATHER on turn 1, the leader's previous resolved action after, default when I lead (A18)", () => {
  const big = run([...field(60), { id: "0x00000000000000000000000000000000c0c0c0c0", policy: { ...copy, opening: "COPY_LEADER" } }], RANDOMNESS, { ...OPTS, trace: true });
  assert.ok(copyLeaderCheck(big).copied > 300);
  // a copier that takes the lead on turn 1 (GATHER +2 vs a guard's +1) must play its default, not copy itself
  const lead = run([
    { id: "0x00000000000000000000000000000000000000c1", policy: { ...copy, opening: "COPY_LEADER", default: "COPY_LEADER" } },
    { id: "0x00000000000000000000000000000000000000c2", policy: { ...copy, name: "guard", opening: "GUARD", default: "GUARD" } },
  ], RANDOMNESS, { ...OPTS, trace: true });
  assert.ok(copyLeaderCheck(lead).led > 250);
});

test("points: 100 for rank 1, 0 from rank 101, house never scores", () => {
  assert.deepEqual([points(1), points(4), points(100), points(101), points(1, true)], [100, 97, 1, 0, 0]);
});

test("presets: 8, schema-valid, distinct names", () => {
  assert.equal(PRESETS.length, 8);
  PRESETS.forEach((p) => Policy.parse(p));
  assert.equal(new Set(PRESETS.map((p) => p.name)).size, 8);
});
