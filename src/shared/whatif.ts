// One-rule what-if (M5): every legal single-rule change to a stall, each re-run on the same night (same seed, same field),
// and the one that would have moved its rank most. Computed, never scripted: no gain → the honest line, no chip.
import type { Hex } from "viem";
import { ACTIONS, CONDITIONS, Policy, shadowed, type Rule } from "./policy/index.ts";
import { runNight, presetPolicy, PRESET_KEYS, PRESET_LABEL, type PublicStall, type PresetKey } from "./night.ts";
import { practiceField } from "./story.ts";

type RuleT = Policy["rules"][number];
export type Change =
  | { kind: "add"; rule: RuleT; grudgeRaised?: boolean }
  | { kind: "drop"; index: number }
  | { kind: "change"; index: number; then: RuleT["then"] }
  | { kind: "toggle"; index: number };
export type Candidate = { change: Change; policy: Policy };

/** `turn_after` takes one of these n when it is added (seed-data.md: n ∈ {100, 200}). */
export const TURN_AFTER_N = [100, 200] as const;

/** The exact candidate set (seed-data.md "Guarantee, not hope"), in a fixed order; schema-invalid or shadowed ones skipped. */
export function candidates(p: Policy): Candidate[] {
  const out: Candidate[] = [];
  const push = (change: Change, next: Policy) => {
    const ok = Policy.safeParse(next);
    if (!ok.success) return;
    if (shadowed(ok.data).length > shadowed(p).length) return; // the change made a rule that can never fire
    out.push({ change, policy: ok.data });
  };
  if (p.rules.length < 3) {
    for (const c of CONDITIONS)
      for (const then of ACTIONS)
        for (const n of c === "turn_after" ? TURN_AFTER_N : [undefined]) {
          const rule = (n === undefined ? { if: c, then } : { if: c, n, then }) as RuleT;
          const raise = c === "partner_stole_from_me" && p.grudge === 0;
          push({ kind: "add", rule, ...(raise ? { grudgeRaised: true } : {}) }, { ...p, grudge: raise ? 1 : p.grudge, rules: [...p.rules, rule] });
        }
  }
  p.rules.forEach((_, i) => push({ kind: "drop", index: i }, { ...p, rules: p.rules.filter((_, k) => k !== i) }));
  p.rules.forEach((r, i) => {
    for (const then of ACTIONS) if (then !== r.then) push({ kind: "change", index: i, then }, { ...p, rules: p.rules.map((x, k) => (k === i ? { ...x, then } : x)) });
  });
  p.rules.forEach((r, i) => push({ kind: "toggle", index: i }, { ...p, rules: p.rules.map((x, k) => (k === i ? { ...x, not: !r.not || undefined } : x)) }));
  return out.map((c) => ({ ...c, policy: stripUndefined(c.policy) }));
}

const stripUndefined = (p: Policy): Policy => ({ ...p, rules: p.rules.map((r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined)) as RuleT) });

// ---------- words on the chip ----------
const COND: Record<(typeof CONDITIONS)[number], string> = {
  partner_stole_from_me: "robbed",
  partner_is_thief: "neighbour is a thief",
  partner_shared_with_me: "neighbour traded with me",
  partner_richer: "neighbour is richer",
  partner_poorer: "neighbour is poorer",
  partner_is_leader: "neighbour is top 10",
  i_am_leading: "I'm top 10",
  i_am_behind: "I'm in the bottom half",
  turn_after: "after turn",
};
export const ACTION_CHIP: Record<RuleT["then"], string> = { GATHER: "GATHER", GUARD: "GUARD", SHARE: "SHARE", STEAL: "STEAL", COPY_LEADER: "COPY TOP" };

/** "if robbed (last 3 turns) → STEAL", "after turn 200 → GUARD", "unless neighbour is richer → SHARE" */
export function ruleChip(r: RuleT, grudge: number): string {
  if (r.if === "turn_after") return `${r.not ? `until turn ${r.n}` : `after turn ${r.n}`} → ${ACTION_CHIP[r.then]}`;
  const memo = r.if === "partner_stole_from_me" ? ` (last ${grudge} turn${grudge === 1 ? "" : "s"})` : "";
  return `${r.not ? "unless" : "if"} ${COND[r.if]}${memo} → ${ACTION_CHIP[r.then]}`;
}

export function changeChip(base: Policy, c: Candidate): string {
  const ch = c.change;
  if (ch.kind === "add") return `+ ${ruleChip(ch.rule, c.policy.grudge)}`;
  if (ch.kind === "drop") return `drop: ${ruleChip(base.rules[ch.index], base.grudge)}`;
  if (ch.kind === "change") return `${ruleChip({ ...base.rules[ch.index], then: ch.then }, base.grudge)} (was ${ACTION_CHIP[base.rules[ch.index].then]})`;
  return `${ruleChip(c.policy.rules[ch.index], c.policy.grudge)} (flipped)`;
}

// ---------- the search ----------
export type Ranked = { rank: number; resultHash: Hex; fieldSize: number };

export function rankIn(n: number, seed: Hex, field: PublicStall[], id: Hex, tableId?: string): Ranked {
  const { result } = runNight(n, seed, field, Date.now, false, tableId);
  return { rank: result.ranking.findIndex((r) => r.id.toLowerCase() === id.toLowerCase()) + 1, resultHash: result.resultHash, fieldSize: result.ranking.length };
}

export type Suggestion =
  | { kind: "chip"; chip: string; policy: Policy; from: number; to: number; tried: number }
  | { kind: "preset"; preset: PresetKey; label: string; policy: Policy; from: number; to: number; tried: number }
  | { kind: "hold"; from: number; tried: number };

/**
 * The best single-rule change for stall `policy` in night `n` (field = N's field, your stall placed by practiceField).
 * Ties → the first candidate in the fixed order. No candidate gains → the best preset that does; none → "hold".
 * A generator: it yields after every full re-run so a caller can spread the search over frames (suggestAsync).
 */
export function* suggestSteps(n: number, seed: Hex, baseField: PublicStall[], policy: Policy, myId?: Hex | null, tableId?: string): Generator<[number, number], Suggestion> {
  const place = (p: Policy) => practiceField(baseField, n, p, myId);
  const base = place(policy);
  const from = rankIn(n, seed, base.field, base.id, tableId).rank;
  const cs = candidates(policy);
  const total = cs.length + PRESET_KEYS.length;
  let best: { c: Candidate; rank: number } | null = null;
  for (const [k, c] of cs.entries()) {
    const pf = place(c.policy);
    const r = rankIn(n, seed, pf.field, pf.id, tableId).rank;
    if (r < from && (!best || r < best.rank)) best = { c, rank: r };
    yield [k + 1, total];
  }
  if (best) return { kind: "chip", chip: changeChip(policy, best.c), policy: best.c.policy, from, to: best.rank, tried: cs.length };
  let bestPreset: { k: PresetKey; p: Policy; rank: number } | null = null;
  for (const [j, k] of PRESET_KEYS.entries()) {
    const p = presetPolicy(k);
    const pf = place(p);
    const r = rankIn(n, seed, pf.field, pf.id, tableId).rank;
    if (r < from && (!bestPreset || r < bestPreset.rank)) bestPreset = { k, p, rank: r };
    yield [cs.length + j + 1, total];
  }
  if (bestPreset) return { kind: "preset", preset: bestPreset.k, label: PRESET_LABEL[bestPreset.k], policy: bestPreset.p, from, to: bestPreset.rank, tried: total };
  return { kind: "hold", from, tried: total };
}

export function suggest(n: number, seed: Hex, baseField: PublicStall[], policy: Policy, myId?: Hex | null, onProgress?: (done: number, total: number) => void, tableId?: string): Suggestion {
  const it = suggestSteps(n, seed, baseField, policy, myId, tableId);
  for (;;) {
    const step = it.next();
    if (step.done) return step.value;
    onProgress?.(...step.value);
  }
}

/** The same search, yielding to the event loop every few re-runs (the fallback when a Web Worker is unavailable). */
export async function suggestAsync(n: number, seed: Hex, baseField: PublicStall[], policy: Policy, myId?: Hex | null, budgetMs = 12, tableId?: string): Promise<Suggestion> {
  const it = suggestSteps(n, seed, baseField, policy, myId, tableId);
  let t0 = Date.now();
  for (;;) {
    const step = it.next();
    if (step.done) return step.value;
    if (Date.now() - t0 > budgetMs) {
      await new Promise((r) => setTimeout(r, 0));
      t0 = Date.now();
    }
  }
}

export type { RuleT as RuleShape };
export { Rule };
