// Property-based check of the night engine (fast-check): instead of the fixed fields used elsewhere, generate whole
// random markets (seat count, every stall's policy, ids and the night's seed) and assert what must hold for EVERY night.
import { describe, expect, test } from "vitest";
import fc from "fast-check";
import { pad, toHex, type Hex } from "viem";
import { ACTIONS, CONDITIONS, Policy } from "../policy/index.ts";
import { run, START_COINS, TURNS, PAYOFF, ALONE, type Agent } from "../sim/index.ts";
import { OPTS } from "./opts.ts";

/** The number of generated markets per run. Published in the README; change both together. */
export const MARKETS = 2000;
const MAX_GAIN = Math.max(ALONE, ...PAYOFF.flat()); // the most coins any stall can gain in one turn

const action = fc.constantFrom(...ACTIONS);
type GenRule = { if: (typeof CONDITIONS)[number]; n?: number; then: (typeof ACTIONS)[number] };
const rule: fc.Arbitrary<GenRule> = fc.constantFrom(...CONDITIONS).chain((c): fc.Arbitrary<GenRule> =>
  c === "turn_after"
    ? fc.record({ if: fc.constant(c), n: fc.integer({ min: 1, max: TURNS }), then: action })
    : fc.record({ if: fc.constant(c), then: action }),
);
const policy = fc
  .record({ name: fc.stringMatching(/^[a-z][a-z0-9-]{0,23}$/), opening: action, default: action, grudge: fc.integer({ min: 0, max: 20 }), rules: fc.array(rule, { maxLength: 3 }) })
  // the schema's one cross-field rule: partner_stole_from_me needs a grudge of at least 1 turn
  .map((p) => ({ v: 1 as const, ...p, grudge: p.rules.some((r) => r.if === "partner_stole_from_me") ? Math.max(1, p.grudge) : p.grudge }))
  .map((p) => Policy.parse(p)); // every generated policy is one the seal route would accept
const hex32 = fc.uint8Array({ minLength: 32, maxLength: 32 }).map((b) => toHex(b) as Hex);
const market = fc.record({
  seed: hex32,
  // 2–41 stalls: odd and even fields (one stall gathers alone on odd nights), from a near-empty night to a busy one
  stalls: fc.uniqueArray(fc.bigInt({ min: 1n, max: (1n << 160n) - 1n }), { minLength: 2, maxLength: 41 }).chain((ids) =>
    fc.tuple(fc.constant(ids), fc.array(policy, { minLength: ids.length, maxLength: ids.length }), fc.array(fc.boolean(), { minLength: ids.length, maxLength: ids.length })),
  ),
  order: fc.array(fc.nat(), { minLength: 41, maxLength: 41 }),
});

describe(`night engine invariants over ${MARKETS} generated markets`, () => {
  test("every night: deterministic, order-blind, no stall lost or duplicated, coins bounded, ranking consistent", () => {
    fc.assert(
      fc.property(market, ({ seed, stalls: [ids, policies, house], order }) => {
        const field: Agent[] = ids.map((id, i) => ({ id: pad(toHex(id), { size: 20 }), policy: policies[i], house: house[i] }));
        const a = run(field, seed, OPTS);
        // the same market handed over in any other order settles to the same hash (the settle sorts by id first)
        const shuffled = field.map((f, i) => [order[i] ?? 0, i, f] as const).sort((x, y) => x[0] - y[0] || x[1] - y[1]).map((x) => x[2]);
        expect(run(shuffled, seed, OPTS).resultHash).toBe(a.resultHash);
        // every stall that traded is ranked exactly once
        expect(a.ranking.length).toBe(field.length);
        expect(new Set(a.ranking.map((r) => r.id.toLowerCase()))).toEqual(new Set(field.map((f) => f.id.toLowerCase())));
        for (let k = 0; k < a.ranking.length; k++) {
          const r = a.ranking[k];
          // coins never go negative and never exceed what 300 best-case turns could earn
          expect(r.coins).toBeGreaterThanOrEqual(0);
          expect(r.coins).toBeLessThanOrEqual(START_COINS + TURNS * MAX_GAIN);
          expect(r.steals).toBeGreaterThanOrEqual(0);
          expect(r.steals).toBeLessThanOrEqual(TURNS);
          // ranking order: more coins first; on equal coins, fewer steals first
          if (k > 0) {
            const p = a.ranking[k - 1];
            expect(p.coins >= r.coins).toBe(true);
            if (p.coins === r.coins) expect(p.steals <= r.steals).toBe(true);
          }
        }
      }),
      { numRuns: MARKETS, seed: 20261128 },
    );
  });
});
