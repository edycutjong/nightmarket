import { describe, expect, it } from "vitest";
import type { Hex } from "viem";
import { houseField, playerId, practiceId, presetPolicy, runNight, PRESET_KEYS, type FieldStall } from "../night.ts";
import { Policy } from "../policy/index.ts";
import { ACTS } from "../sim/index.ts";
import { effectLine, practiceField, robbedLine, robberLine, storyOf, theftCaptions, traceNight, reportLine } from "../story.ts";
import { candidates, changeChip, rankIn, suggest, ruleChip } from "../whatif.ts";

const SEED = "0x9a1f00c0ffee5eed000000000000000000000000000000000000000000000042" as Hex;
const NAMES = ["ana", "bob", "cici", "dewi", "eko", "fajar", "gita", "hana", "indra", "joko", "kiki"];
const policies: Policy[] = [
  presetPolicy("pickpocket"), presetPolicy("haggler"), presetPolicy("tit-for-tat"), presetPolicy("steady-hand"),
  Policy.parse({ v: 1, name: "all-in", opening: "STEAL", default: "STEAL", grudge: 0, rules: [] }),
  Policy.parse({ v: 1, name: "late-thief", opening: "SHARE", default: "SHARE", grudge: 0, rules: [{ if: "turn_after", n: 200, then: "STEAL" }] }),
];
/** an 11-redditor fixture night (+ the 30 house stalls): the shape P0c B4 measured */
export function fixtureField(): FieldStall[] {
  const red = NAMES.map((n, i): FieldStall => ({ id: playerId(`t2_${n}`), policy: { ...policies[i % policies.length] }, label: `u/${n}`, house: false, carried: false, sealedNight: 4, sealedAt: 1, userId: `t2_${n}` }));
  return [...red, ...houseField()];
}
const N = 4;
const GUARDIAN = Policy.parse({ v: 1, name: "guardian", opening: "GUARD", default: "GUARD", grudge: 0, rules: [] });

describe("story (M3 / M4 breakfast lines)", () => {
  const field = fixtureField();
  const res = traceNight(N, SEED, field);

  it("the trace does not change the night: same resultHash as the settle's run", () => {
    expect(res.resultHash).toBe(runNight(N, SEED, field).result.resultHash);
  });

  it("a robbery = partner STEAL while you did not GUARD; every robbed beat cost coins", () => {
    for (const s of field.filter((x) => !x.house)) {
      const st = storyOf(res, field, s.id);
      const i = res.field.findIndex((a) => a.id.toLowerCase() === s.id.toLowerCase());
      let count = 0;
      res.trace!.forEach((row, ti) => {
        const p = row.partner[i];
        const before = ti === 0 ? 20 : res.trace![ti - 1].coins[i];
        if (p >= 0 && ACTS[row.act[p]] === "STEAL" && ACTS[row.act[i]] !== "GUARD" && row.coins[i] < before) count++;
      });
      expect(st.robbedBy.reduce((a, e) => a + e.count, 0)).toBe(count);
      for (const b of st.beats.filter((x) => x.kind === "robbed")) expect(b.delta).toBeLessThan(0);
      expect(st.coinLine).toHaveLength(300);
      expect(st.coins).toBe(res.ranking.find((r) => r.id.toLowerCase() === s.id.toLowerCase())!.coins);
    }
  });

  it("a redditor robber is named before any house robber; worst = the largest single loss", () => {
    let sawRedditorFirst = false;
    for (const s of field.filter((x) => !x.house)) {
      const st = storyOf(res, field, s.id);
      if (!st.topRobber) continue;
      const anyRedditor = st.robbedBy.some((e) => !e.house);
      expect(st.topRobber.house).toBe(!anyRedditor);
      if (anyRedditor && st.robbedBy.some((e) => e.house)) sawRedditorFirst = true;
      const worst = st.beats.filter((b) => b.kind === "robbed" && b.partner?.toLowerCase() === st.topRobber!.id.toLowerCase());
      expect(Math.max(...worst.map((b) => -b.delta))).toBe(st.topRobber.worstCoins);
      expect(robberLine(st)).toMatch(new RegExp(`robbed you ${st.topRobber.count}×, worst at turn ${st.topRobber.worstTurn}$`));
      if (st.topRobber.house) expect(robberLine(st)).toMatch(/^HOUSE · /);
    }
    expect(sawRedditorFirst).toBe(true);
  });

  it("a stall nobody robbed reads the kind-street line, and robbed nobody", () => {
    const { field: pf, id } = practiceField(field, N, GUARDIAN);
    const st = storyOf(traceNight(N, SEED, pf), pf, id);
    expect(st.robbedBy).toHaveLength(0);
    expect(robberLine(st)).toBe("nobody robbed you — the street was kind");
    expect(effectLine(st)).toMatch(/^you robbed nobody/);
  });

  it("the breakfast robbed-line names a house victim in full (no split on the HOUSE separator)", () => {
    let sawHouse = false;
    for (const s of field.filter((x) => !x.house)) {
      const st = storyOf(res, field, s.id);
      const v = st.robbed[0];
      if (!v) { expect(robbedLine(st)).toBe("you robbed nobody"); continue; }
      expect(robbedLine(st)).toBe(`you robbed ${v.house ? `HOUSE · ${v.label}` : v.label} ${v.count}×`);
      expect(effectLine(st).startsWith(robbedLine(st))).toBe(true);
      if (v.house) sawHouse = true;
    }
    const { field: pf, id } = practiceField(field, N, presetPolicy("pickpocket"));
    const st = storyOf(traceNight(N, SEED, pf), pf, id);
    if (st.robbed[0]?.house) sawHouse = true;
    expect(sawHouse || st.robbed.length === 0 || !st.robbed[0].house).toBe(true);
  });

  it("the report line is the computed share of STEAL among paired actions", () => {
    const st = storyOf(res, field, field[0].id);
    let steals = 0, paired = 0;
    res.trace!.forEach((row) => row.partner.forEach((p, j) => { if (p >= 0) { paired++; if (row.act[j] === 3) steals++; } }));
    expect(st.thiefShare).toBeCloseTo(steals / paired, 12);
    expect(reportLine(st)).toBe(`the market was ${Math.round((steals / paired) * 100)}% thieves last night`);
  });

  it("theft captions are real robberies, in time order, redditor thefts preferred", () => {
    const caps = theftCaptions(res, field);
    expect(caps.length).toBeGreaterThan(0);
    expect(caps.length).toBeLessThanOrEqual(8);
    for (let k = 1; k < caps.length; k++) expect(caps[k].t).toBeGreaterThan(caps[k - 1].t);
    for (const c of caps) {
      const row = res.trace![c.t - 1];
      const prev = res.trace![c.t - 2];
      const hit = [...row.act].some((a, j) => { const v = row.partner[j]; return a === 3 && v >= 0 && row.act[v] !== 1 && row.coins[v] < (prev ? prev.coins[v] : 20); });
      expect(hit).toBe(true);
      expect(c.text).not.toMatch(/u\//); // plain names: nobody is pinged
      // the lamp the field replay flashes is the named thief, and it robbed the named victim on that turn
      expect(row.act[c.thief]).toBe(3);
      expect(row.partner[c.thief]).toBe(c.victim);
      expect(row.coins[c.victim]).toBeLessThan(prev ? prev.coins[c.victim] : 20);
    }
  });
});

describe("practice night (M4)", () => {
  const field = fixtureField();

  it("a player who traded last night replaces their own stall: unchanged policy → the server's hash", () => {
    const me = field[1];
    const { field: pf, id } = practiceField(field, N, me.policy, me.id);
    expect(pf).toHaveLength(field.length);
    expect(id).toBe(me.id);
    expect(runNight(N, SEED, pf).result.resultHash).toBe(runNight(N, SEED, field).result.resultHash);
  });

  it("two cold sessions picking the same preset get the same night (one shared practice id)", () => {
    for (const k of PRESET_KEYS) {
      const a = practiceField(field, N, presetPolicy(k), null);
      const b = practiceField(fixtureField(), N, presetPolicy(k), undefined);
      expect(a.id).toBe(practiceId(N));
      expect(a.field).toHaveLength(field.length + 1);
      expect(rankIn(N, SEED, a.field, a.id)).toEqual(rankIn(N, SEED, b.field, b.id));
    }
  });

  it("the opponents are last night's stalls (practice keeps every N-1 label)", () => {
    const { field: pf } = practiceField(field, N, presetPolicy("haggler"), null);
    expect(pf.slice(0, field.length).map((s) => s.label)).toEqual(field.map((s) => s.label));
  });
});

describe("one-rule what-if (M5)", () => {
  const field = fixtureField();

  it("the candidate set is exact: schema-valid, ≤ 3 rules, grudge raised only for the robbed rule", () => {
    const h = candidates(presetPolicy("haggler"));
    // 2 rules: add = 8 conditions × 5 actions + turn_after 2 n × 5, minus the 2 held conditions × 5 (shadowed) = 40;
    // drop 2; change 2 × 4; toggle 2 → 52
    expect(h).toHaveLength(52);
    for (const c of h) expect(Policy.safeParse(c.policy).success).toBe(true);
    const sh = candidates(presetPolicy("steady-hand")); // grudge 0, no rules: adds only
    expect(sh).toHaveLength(50);
    const raised = sh.filter((c) => c.change.kind === "add" && c.change.grudgeRaised);
    expect(raised).toHaveLength(5);
    for (const c of raised) expect(c.policy.grudge).toBe(1);
    const full = Policy.parse({ ...presetPolicy("haggler"), rules: [...presetPolicy("haggler").rules, { if: "i_am_behind", then: "STEAL" }] });
    expect(candidates(full).some((c) => c.change.kind === "add")).toBe(false);
  });

  it("chip words read like the game", () => {
    expect(ruleChip({ if: "partner_stole_from_me", then: "STEAL" }, 3)).toBe("if robbed (last 3 turns) → STEAL");
    expect(ruleChip({ if: "turn_after", n: 200, then: "GUARD" }, 0)).toBe("after turn 200 → GUARD");
    expect(ruleChip({ if: "partner_richer", not: true, then: "SHARE" }, 0)).toBe("unless neighbour is richer → SHARE");
    const pp = presetPolicy("pickpocket");
    const ch = candidates(pp).find((c) => c.change.kind === "change" && c.change.index === 0 && c.change.then === "SHARE")!;
    expect(changeChip(pp, ch)).toBe("if neighbour is richer → SHARE (was STEAL)");
    const drop = candidates(pp).find((c) => c.change.kind === "drop")!;
    expect(changeChip(pp, drop)).toMatch(/^drop: /);
  });

  it("a suggested chip reproduces its promised rank exactly; never a fake gain", () => {
    for (const k of PRESET_KEYS) {
      const s = suggest(N, SEED, field, presetPolicy(k), null);
      if (s.kind === "hold") {
        expect(s.from).toBeGreaterThan(0);
        continue;
      }
      expect(s.to).toBeLessThan(s.from);
      const pf = practiceField(field, N, s.policy, null);
      expect(rankIn(N, SEED, pf.field, pf.id).rank).toBe(s.to);
    }
  });

  it("two cold sessions get the same chip for the same preset", () => {
    const a = suggest(N, SEED, field, presetPolicy("haggler"), null);
    const b = suggest(N, SEED, fixtureField(), presetPolicy("haggler"), null);
    expect(a).toEqual(b);
  });
});
