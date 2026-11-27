// A2 (280 chars), A3 (schema gate on injection), A4 (readback round-trip), canonical hashing.
import { test } from "vitest";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Policy, PRESETS, ACTIONS, CONDITIONS, readback, canonical, policyHash } from "../policy/index.ts";

const fakeFetch = (content: string, status = 200) =>
  (async () => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status })) as unknown as typeof fetch;

test("readback names every action and condition of the policy, in rule order, with 'first matching rule wins' (A4)", () => {
  const all: Policy[] = [...PRESETS];
  // one policy per condition (incl. negated) so every phrase is exercised
  CONDITIONS.forEach((c, k) =>
    all.push(Policy.parse({ v: 1, name: `c${k}`, opening: ACTIONS[k % 5], default: ACTIONS[(k + 1) % 5], grudge: k + 1, rules: [
      c === "turn_after" ? { if: c, n: 100 + k, then: ACTIONS[(k + 2) % 5] } : { if: c, then: ACTIONS[(k + 2) % 5] },
      c === "turn_after" ? { if: c, not: true, n: 7, then: ACTIONS[(k + 3) % 5] } : { if: c, not: true, then: ACTIONS[(k + 3) % 5] },
    ] })),
  );
  for (const p of all) {
    const text = readback(p).join("\n");
    for (const a of [p.opening, p.default, ...p.rules.map((r) => r.then)]) assert.ok(text.includes(a), `${p.name}: ${a}`);
    if (p.rules.length) assert.match(text, /first matching rule wins/);
    let at = 0;
    p.rules.forEach((r, i) => {
      const idx = text.indexOf(`  ${i + 1}. If `);
      assert.ok(idx > at, `${p.name}: rule ${i + 1} in order`);
      at = idx;
      if (r.if === "turn_after") assert.ok(text.includes(`turn ${r.n}`));
    });
  }
  const negs = readback(all.at(-1)!).join("\n");
  assert.match(negs, /turn 7 or earlier/);
});

test("canonical JSON: sorted keys, no whitespace, undefined dropped; policyHash is stable", () => {
  const p = PRESETS[2];
  const shuffled = JSON.parse(JSON.stringify({ rules: p.rules, grudge: p.grudge, default: p.default, opening: p.opening, name: p.name, v: 1 }));
  assert.equal(canonical(shuffled), canonical(p));
  assert.equal(policyHash(shuffled), policyHash(p));
  assert.ok(!/\s/.test(canonical(p).replace(/"[^"]*"/g, "")));
});

test("grudge 0 with partner_stole_from_me is rejected (the rule could never fire); grudge 1 reads '1 turn'", () => {
  const base = { v: 1, name: "g", opening: "GATHER", default: "GATHER", rules: [{ if: "partner_stole_from_me", then: "STEAL" }] };
  assert.equal(Policy.safeParse({ ...base, grudge: 0 }).success, false);
  assert.match(readback(Policy.parse({ ...base, grudge: 1 })).join(" "), /last 1 turn\b/);
});
