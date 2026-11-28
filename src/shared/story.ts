// The breakfast story of one stall in one night, read from the engine's per-turn trace: who robbed you (and when),
// whom you robbed, whom you traded with, the beats the stage slows on, and the street-wide report line.
// Pure and deterministic — the client (practice night, breakfast) and the server tests run the same code.
import type { Hex } from "viem";
import { ACTS, START_COINS, replayOf, type Act, type NightResult } from "./sim/index.ts";
import { runNight, practiceId, type PublicStall } from "./night.ts";
import type { Policy } from "./policy/index.ts";

/** One counterpart in your night: how often, how much, and the single worst (or best) turn. */
export type Encounter = { id: Hex; label: string; house: boolean; count: number; coins: number; worstTurn: number; worstCoins: number };

export type Beat = { t: number; kind: "robbed" | "robbed-them" | "decisive"; partner: Hex | null; me: Act; them: Act | null; delta: number };

export type Story = {
  id: Hex;
  label: string;
  rank: number;
  fieldSize: number;
  redditors: number;
  coins: number;
  /** robberies against you: partner STEAL while you did not GUARD and your coins fell that turn (a broke stall cannot be robbed) */
  robbedBy: Encounter[];
  /** the robber the caption names: the top redditor robber by coins lost; a house stall only when no redditor robbed you */
  topRobber: Encounter | null;
  /** you STEAL while your partner did not GUARD and their coins fell (coins = what they lost) */
  robbed: Encounter[];
  /** both stalls played SHARE */
  tradedWith: Encounter[];
  beats: Beat[];
  /** your coins after every turn (300 numbers) — the stage's coin line */
  coinLine: number[];
  /** share of all paired actions that were STEAL, 0..1 */
  thiefShare: number;
  resultHash: Hex;
};

const plain = (label: string) => label.replace(/^u\//, "");

/** Runs a night with the trace on (same field, same seed → the same resultHash as the settle). */
export function traceNight(n: number, seed: Hex, field: PublicStall[], tableId?: string): NightResult {
  return runNight(n, seed, field, Date.now, true, tableId).result;
}

function bump(m: Map<string, Encounter>, s: PublicStall, t: number, coins: number) {
  const k = s.id.toLowerCase();
  const e = m.get(k) ?? { id: s.id, label: s.label, house: s.house, count: 0, coins: 0, worstTurn: 0, worstCoins: 0 };
  e.count += 1;
  e.coins += coins;
  if (coins > e.worstCoins) {
    e.worstCoins = coins;
    e.worstTurn = t;
  }
  m.set(k, e);
}

/** Redditors first, then by coins (desc), then count, then earliest worst turn — a stable, explainable order. */
const byWeight = (a: Encounter, b: Encounter) =>
  Number(a.house) - Number(b.house) || b.coins - a.coins || b.count - a.count || a.worstTurn - b.worstTurn;

export function storyOf(res: NightResult, field: PublicStall[], id: Hex): Story {
  if (!res.trace) throw new Error("storyOf(): run with the trace on");
  const tr = res.trace;
  const i = res.field.findIndex((a) => a.id.toLowerCase() === id.toLowerCase());
  if (i < 0) throw new Error(`storyOf(): ${id} not in this night`);
  const stallOf = new Map(field.map((s) => [s.id.toLowerCase(), s]));
  const houseLabel = (aid: Hex): PublicStall => stallOf.get(aid.toLowerCase()) ?? { id: aid, label: "house stall", house: true } as PublicStall;
  const robbedBy = new Map<string, Encounter>(), robbed = new Map<string, Encounter>(), traded = new Map<string, Encounter>();
  const beats: Beat[] = [];
  const coinLine: number[] = [];
  let steals = 0, paired = 0;
  for (let t = 1; t <= tr.length; t++) {
    const row = tr[t - 1];
    const prev = t === 1 ? START_COINS : tr[t - 2].coins[i];
    const delta = row.coins[i] - prev;
    coinLine.push(row.coins[i]);
    for (let j = 0; j < row.partner.length; j++) if (row.partner[j] >= 0) {
        paired++;
        if (row.act[j] === 3) steals++;
      }
    const p = row.partner[i];
    if (p < 0) continue;
    const me = ACTS[row.act[i]], them = ACTS[row.act[p]];
    const other = houseLabel(res.field[p].id);
    const theirDelta = row.coins[p] - (t === 1 ? START_COINS : tr[t - 2].coins[p]);
    if (them === "STEAL" && me !== "GUARD" && delta < 0) {
      bump(robbedBy, other, t, -delta);
      beats.push({ t, kind: "robbed", partner: other.id, me, them, delta });
    }
    if (me === "STEAL" && them !== "GUARD" && theirDelta < 0) {
      bump(robbed, other, t, -theirDelta);
      beats.push({ t, kind: "robbed-them", partner: other.id, me, them, delta });
    }
    if (me === "SHARE" && them === "SHARE") bump(traded, other, t, delta);
  }
  const dec = replayOf(res, res.field[i].id).decisive;
  if (!beats.some((b) => b.t === dec.t)) beats.push({ t: dec.t, kind: "decisive", partner: dec.partner, me: dec.action, them: dec.partnerAction, delta: dec.delta });
  beats.sort((a, b) => a.t - b.t);
  const rb = [...robbedBy.values()].sort(byWeight);
  const me = stallOf.get(res.field[i].id.toLowerCase());
  return {
    id: res.field[i].id,
    label: me?.label ?? "YOU",
    rank: res.ranking.findIndex((r) => r.id.toLowerCase() === id.toLowerCase()) + 1,
    fieldSize: res.ranking.length,
    redditors: res.ranking.filter((r) => !r.house).length,
    coins: tr[tr.length - 1].coins[i],
    robbedBy: rb,
    topRobber: rb[0] ?? null,
    robbed: [...robbed.values()].sort(byWeight),
    tradedWith: [...traded.values()].sort(byWeight),
    beats,
    coinLine,
    thiefShare: paired ? steals / paired : 0,
    resultHash: res.resultHash,
  };
}

/** "bob robbed you 4×, worst at turn 212" / "HOUSE · Sate Ayam robbed you 2×…" / the kind-street line. */
export function robberLine(s: Story, victim = "you"): string {
  const r = s.topRobber;
  if (!r) return `nobody robbed ${victim} — the street was kind`;
  const who = r.house ? `HOUSE · ${r.label}` : r.label;
  return `${who} robbed ${victim} ${r.count}×, worst at turn ${r.worstTurn}`;
}

/** "you robbed u/bob 3×" (or "you robbed nobody") — the breakfast line; redditor victims named before house stalls. */
export function robbedLine(s: Story): string {
  const v = s.robbed[0];
  return v ? `you robbed ${v.house ? `HOUSE · ${v.label}` : v.label} ${v.count}×` : "you robbed nobody";
}

/** "you robbed u/bob 3× · traded with u/ana 5×" — the practice stamp's effect on named neighbours. */
export function effectLine(s: Story): string {
  const parts: string[] = [robbedLine(s)];
  const t = s.tradedWith[0];
  if (t) parts.push(`traded with ${t.house ? `HOUSE · ${t.label}` : t.label} ${t.count}×`);
  return parts.join(" · ");
}

export const reportLine = (s: Story) => `the market was ${Math.round(s.thiefShare * 100)}% thieves last night`;

/** Live captions for the field view (S1): real thefts with a redditor in them first, spread across the night. */
export function theftCaptions(res: NightResult, field: PublicStall[], max = 8): { t: number; text: string; thief: number; victim: number }[] {
  if (!res.trace) throw new Error("theftCaptions(): run with the trace on");
  const stallOf = new Map(field.map((s) => [s.id.toLowerCase(), s]));
  const name = (k: number) => {
    const s = stallOf.get(res.field[k].id.toLowerCase());
    return s ? (s.house ? s.label : plain(s.label)) : "a stall";
  };
  const red = (k: number) => !stallOf.get(res.field[k].id.toLowerCase())?.house;
  const events: { t: number; a: number; v: number; loss: number; score: number }[] = [];
  res.trace.forEach((row, ti) => {
    for (let a = 0; a < row.partner.length; a++) {
      const v = row.partner[a];
      if (v < 0 || row.act[a] !== 3 || row.act[v] === 1) continue;
      const loss = (ti === 0 ? START_COINS : res.trace![ti - 1].coins[v]) - row.coins[v];
      if (loss <= 0) continue; // a broke stall loses nothing: not a robbery
      events.push({ t: ti + 1, a, v, loss, score: (red(a) ? 2 : 0) + (red(v) ? 2 : 0) + loss / 10 });
    }
  });
  const buckets = new Map<number, (typeof events)[number]>();
  const width = Math.ceil(res.turns / max);
  for (const e of events) {
    const b = Math.floor((e.t - 1) / width);
    const cur = buckets.get(b);
    if (!cur || e.score > cur.score) buckets.set(b, e);
  }
  return [...buckets.values()].sort((x, y) => x.t - y.t).map((e) => ({ t: e.t, text: `${name(e.a)} robbed ${name(e.v)} · turn ${e.t}`, thief: e.a, victim: e.v }));
}

/**
 * The practice field: Night N-1's field with your draft stall in it. A player who traded in N-1 replaces their own stall
 * (never two stalls of one player); anyone else takes the one shared practice id for that night, lettered YOU.
 */
export function practiceField(field: PublicStall[], settledNight: number, policy: Policy, myId?: Hex | null, label = "YOU"): { field: PublicStall[]; id: Hex } {
  const mine = myId ? field.find((s) => !s.house && s.id.toLowerCase() === myId.toLowerCase()) : undefined;
  if (mine) return { id: mine.id, field: field.map((s) => (s === mine ? { ...s, policy } : s)) };
  const id = practiceId(settledNight);
  return { id, field: [...field, { id, policy, label, house: false, carried: false, sealedNight: settledNight, sealedAt: 0 }] };
}
