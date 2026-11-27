// The daily loop's server side around a seal: cached suggestions for the shared practice stall (M5), streaks (M11),
// the throttled post-flair progress line (M12) and the player's user flair (M16). Every Reddit call here is best-effort:
// a seal never fails because a flair did.
import type { Hex } from "viem";
import { closesAt as closeOf, presetPolicy, streakSlot, playerId, CARRY_CAP, DAY_MS, PRESET_KEYS, type PresetKey } from "../shared/night.ts";
import { suggest, type Suggestion } from "../shared/whatif.ts";
import { KEYS, initState, readField, readMeta, readResult, type KV, type MarketOpts, type RedditPort } from "./market.ts";

export const SUGGEST_KEY = (n: number, preset: PresetKey) => `suggest:${n}:${preset}`;
export const POST_FLAIR_THROTTLE_MS = 60_000;

/** The latest night whose field is public (counted or settled): the practice night replays it. */
export async function latestSettled(kv: KV): Promise<number | null> {
  const n = Number((await kv.get(KEYS.current)) ?? 0);
  for (let m = n; m >= Math.max(0, n - 2); m--) {
    const meta = await readMeta(kv, m);
    if (meta && meta.status !== "open" && (await kv.exists(KEYS.result(m)))) return m;
  }
  return null;
}

export type CachedSuggestion = Suggestion & { night: number; preset: PresetKey; ms: number };

/** suggest:{N}:{preset} — read, or compute once and store (two visitors with the same preset get the same chip). */
export async function suggestionFor(kv: KV, preset: PresetKey, o: Pick<MarketOpts, "clock">, night?: number): Promise<CachedSuggestion | null> {
  const n = night ?? (await latestSettled(kv));
  if (n === null) return null;
  if (night !== undefined) {
    const meta = await readMeta(kv, n);
    if (!meta || meta.status === "open") return null; // never compute on a night whose field is still hidden
  }
  const hit = await kv.get(SUGGEST_KEY(n, preset));
  if (hit) return JSON.parse(hit) as CachedSuggestion;
  const seed = (await kv.get(KEYS.seed(n))) as Hex | undefined;
  if (!seed) return null;
  const field = await readField(kv, n);
  const tableId = (await readMeta(kv, n))?.tableId;
  const clock = o.clock ?? Date.now;
  const t0 = clock();
  const s = suggest(n, seed, field, presetPolicy(preset), null, undefined, tableId);
  const out: CachedSuggestion = { ...s, night: n, preset, ms: clock() - t0 };
  await kv.set(SUGGEST_KEY(n, preset), JSON.stringify(out), { nx: true });
  return JSON.parse((await kv.get(SUGGEST_KEY(n, preset))) ?? JSON.stringify(out)) as CachedSuggestion;
}

/** The settle's last, non-fatal step: all four presets' chips for the night that just settled. */
export async function precomputeSuggestions(kv: KV, n: number, o: MarketOpts): Promise<string[]> {
  const notes: string[] = [];
  for (const k of PRESET_KEYS) {
    try {
      const s = await suggestionFor(kv, k, o, n);
      if (s) notes.push(`suggest ${k}: ${s.kind} ${s.from}${"to" in s ? `→${s.to}` : ""} (${s.tried} tried, ${s.ms} ms)`);
    } catch (e) {
      notes.push(`suggest ${k} failed: ${String((e as Error)?.message ?? e).slice(0, 120)}`);
    }
  }
  o.log?.(`SUGGEST night-${n} ${JSON.stringify(notes)}`);
  return notes;
}

/** Consecutive sealed nights ending at the night that closes at `endClose` (one bit per close day, UTC). */
export async function streakOf(kv: KV, userId: string, endClose: number): Promise<number> {
  let count = 0;
  for (let d = 0; d < 400; d++) {
    const { year, day } = streakSlot(endClose - d * DAY_MS);
    const [bit] = await kv.bitfield(KEYS.streak(userId, year), "get", "u1", day);
    if (!bit) break;
    count++;
  }
  return count;
}

/** The streak shown on the card: through tonight if sealed for it, else through last night (0 if that was missed). */
export async function currentStreak(kv: KV, userId: string, n: number, sealedFor: number | null): Promise<number> {
  const anchor = Number((await kv.get(KEYS.anchor)) ?? 0);
  const closeAt = async (m: number) => (await readMeta(kv, m))?.closesAt ?? (anchor ? closeOf(anchor, m) : 0);
  const end = sealedFor && sealedFor >= n ? await closeAt(sealedFor) : await closeAt(n - 1);
  if (!end) return 0;
  return streakOf(kv, userId, end);
}

export const userFlairText = (streak: number, lastRank: number | null) =>
  `🏮 ${streak} night${streak === 1 ? "" : "s"}${lastRank ? ` · #${lastRank}` : ""}`;

/** After a seal or keep: the post's progress line (≥ 60 s apart) and the player's flair. Never throws. */
export async function afterSeal(
  kv: KV,
  rd: RedditPort,
  userId: string,
  username: string,
  sealedFor: number,
  o: MarketOpts,
): Promise<{ postFlair?: string; userFlair?: string; streak: number; notes: string[] }> {
  const notes: string[] = [];
  const out: { postFlair?: string; userFlair?: string; streak: number; notes: string[] } = { notes, streak: 0 };
  const n = Number((await kv.get(KEYS.current)) ?? 0);
  try {
    const meta = await readMeta(kv, n);
    const last = Number((await kv.get(KEYS.flairAt(n))) ?? 0);
    if (meta?.postId && meta.status === "open" && o.now - last >= POST_FLAIR_THROTTLE_MS) {
      await kv.set(KEYS.flairAt(n), String(o.now));
      const text = `NIGHT ${n} · ${await kv.hLen(KEYS.seals(n))} SEALED`;
      await rd.setPostFlair(meta.postId, text);
      await kv.set(KEYS.flairText(n), text); // the tick's reconcile skips an unchanged line
      out.postFlair = text;
    }
  } catch (e) {
    notes.push(`postFlair: ${String((e as Error)?.message ?? e).slice(0, 120)}`);
  }
  try {
    const streak = await currentStreak(kv, userId, n, sealedFor);
    out.streak = streak;
    const lastRank = Number((await kv.hGet(KEYS.stats(userId), "lastRank")) ?? 0) || null;
    const text = userFlairText(streak, lastRank);
    if (rd.setUserFlair) {
      await rd.setUserFlair(username, text);
      out.userFlair = text;
    }
  } catch (e) {
    notes.push(`userFlair: ${String((e as Error)?.message ?? e).slice(0, 120)}`);
  }
  if (notes.length) o.log?.(`AFTERSEAL ${JSON.stringify(notes)}`);
  return out;
}

// ---------- /api/init view ----------

export type Awning = { label: string; house: boolean; rank: number; coins: number };

/**
 * initState + what the cards need: my sim id, streak, "lamp left on · night k", whether my stall is closed, and last
 * night's street (lantern holder first: three named awnings for the feed card + one lamp per stall, brightness by rank).
 */
export async function initView(kv: KV, userId: string | undefined, o: MarketOpts) {
  const base = await initState(kv, userId, o);
  const n = base.night;
  let street: { awnings: Awning[]; lamps: { h: 0 | 1; b: number }[]; size: number; redditors: number; carry: number } | null = null;
  if (n >= 1) {
    const [res, field] = await Promise.all([readResult(kv, n - 1), readField(kv, n - 1)]);
    if (res && field.length) {
      const byId = new Map(field.map((s) => [s.id.toLowerCase(), s]));
      const rows = res.ranking.map((r) => ({ label: byId.get(r.id.toLowerCase())?.label ?? "stall", house: r.house, rank: r.rank, coins: r.coins }));
      const reds = rows.filter((r) => !r.house);
      const awnings = [...reds, ...rows.filter((r) => r.house)].slice(0, 3);
      const size = rows.length;
      // lamps in field order (the street), brightness 1..9 by final rank
      const lamps = field.map((s) => {
        const r = res.ranking.find((x) => x.id.toLowerCase() === s.id.toLowerCase());
        return { h: (s.house ? 1 : 0) as 0 | 1, b: r ? Math.max(1, 9 - Math.floor(((r.rank - 1) / Math.max(1, size)) * 9)) : 1 };
      });
      street = { awnings, lamps: lamps.slice(0, 80), size, redditors: reds.length, carry: await carryCount(kv, n, field) };
    }
  }
  let mine: Record<string, unknown> | null = null;
  if (userId && base.me) {
    const stall = await kv.hGetAll(KEYS.stall(userId));
    const lastSealed = base.me.lastSealedNight as number | null;
    const sealedFor = base.me.sealedTonight ? n : base.me.sealedNext ? Math.max(n + 1, lastSealed ?? 0) : lastSealed;
    const sealedAt = Number((await kv.hGet(KEYS.sealers, userId)) ?? 0);
    const closed = Boolean(stall.closedAt) && Number(stall.closedAt) >= sealedAt;
    const age = lastSealed !== null && !base.me.sealedTonight && !base.me.sealedNext ? n - lastSealed + 1 : 0;
    mine = {
      id: playerId(userId),
      streak: await currentStreak(kv, userId, n, sealedFor ?? null),
      closed,
      lampLeftOn: !closed && age > 1 && age <= CARRY_CAP ? age : null,
      keepable: Boolean(stall.policy) && !base.me.sealedTonight && !base.me.sealedNext,
    };
  }
  return { ...base, me: base.me ? { ...base.me, ...mine } : null, street };
}

/**
 * How many of last night's redditor stalls trade again tonight — the same test buildField applies at the close: re-sealed
 * for tonight, or carried (under the 21-night cap and not closed after its seal). House stalls always return; not counted.
 */
export async function carryCount(kv: KV, n: number, lastField: { house: boolean; userId?: string; sealedNight: number; sealedAt?: number }[]): Promise<number> {
  const seals = await kv.hGetAll(KEYS.seals(n));
  let count = 0;
  for (const s of lastField) {
    if (s.house || !s.userId) continue;
    const closedAt = Number((await kv.hGet(KEYS.stall(s.userId), "closedAt")) ?? 0);
    if (seals[s.userId]) {
      const sealedAt = (JSON.parse(seals[s.userId]) as { sealedAt: number }).sealedAt;
      if (!(closedAt && closedAt > sealedAt)) count++;
      continue;
    }
    if (n - s.sealedNight >= CARRY_CAP) continue;
    if (closedAt && closedAt > (s.sealedAt ?? 0)) continue;
    count++;
  }
  return count;
}
