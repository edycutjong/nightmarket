// The nightly market: bootstrap, reconcile, overdue settle, open the next night, seal / keep / close.
// Every Reddit and Redis call goes through the two ports below so the whole sequence runs under vitest with
// in-memory fakes and, unchanged, on Devvit (adapters in devvit.ts).
import type { Hex } from "viem";
import { toHex } from "viem";
import {
  CARRY_CAP,
  anchorFor,
  closesAt as closeOf,
  houseField,
  runNight,
  seedCommit,
  streakSlot,
  playerId,
  type FieldStall,
} from "../shared/night.ts";
import { tableIdFor, tableLabel } from "../shared/tables.ts";
import { Policy } from "../shared/policy/index.ts";

/** The subset of Devvit's redis client the market uses. */
export interface KV {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string, options?: { nx?: boolean; expiration?: Date }): Promise<unknown>;
  del(...keys: string[]): Promise<void>;
  exists(...keys: string[]): Promise<number>;
  hSet(key: string, fieldValues: Record<string, string>): Promise<number>;
  hGet(key: string, field: string): Promise<string | undefined>;
  hGetAll(key: string): Promise<Record<string, string>>;
  hDel(key: string, fields: string[]): Promise<number>;
  hLen(key: string): Promise<number>;
  zAdd(key: string, ...members: { member: string; score: number }[]): Promise<number>;
  zRem(key: string, members: string[]): Promise<number>;
  incrBy(key: string, value: number): Promise<number>;
  // streak bitmap: Devvit redis has no setBit/getBit (P0c), so bitfield u1
  bitfield(key: string, ...cmds: (string | number)[]): Promise<number[]>;
}

/** The subset of the Reddit API the market uses (app account). */
export interface RedditPort {
  submitPost(opts: { title: string; postData: Record<string, unknown>; entry: string }): Promise<{ id: string }>;
  /** newest posts in the sub → the first whose title starts with `prefix` (post-intent recovery). */
  findPost(prefix: string): Promise<string | undefined>;
  setPostFlair(postId: string, text: string): Promise<void>;
  comment(postId: string, text: string): Promise<{ id: string }>;
  /** M16: the player's flair in the sub (optional: a port without it simply skips the flair) */
  setUserFlair?(username: string, text: string): Promise<void>;
}

export type MarketOpts = {
  now: number;
  /** playtest only: every scheduler tick is a close (proves a real *scheduled* settle within one tick). */
  closeEveryTick?: boolean;
  /** playtest settle-now: treat the open night as overdue right now */
  force?: boolean;
  log?: (line: string) => void;
  randomSeed?: () => Hex;
  /** a fresh clock for re-checks after awaits (defaults to the fixed `now`) */
  clock?: () => number;
};

export type Meta = {
  opensAt: number;
  closesAt: number;
  seedCommit: Hex;
  tableId: string;
  postId?: string;
  status: "open" | "counted" | "settled";
  settleMs?: number;
};

export type StoredResult = {
  ranking: { id: Hex; coins: number; steals: number; rank: number; house: boolean }[];
  resultHash: Hex;
  policySetHash: Hex;
  tableId: string;
  redditors: number;
  house: number;
  lantern: { id: Hex; label: string; carried: boolean; house: boolean } | null;
};

export type TickReport = {
  action: "idle" | "settled" | "locked" | "bootstrapped";
  night: number;
  settled?: number;
  opened?: number;
  postId?: string;
  notes: string[];
};

const K = {
  current: "night:current",
  anchor: "market:anchor",
  meta: (n: number) => `night:${n}:meta`,
  seed: (n: number) => `night:${n}:seed`,
  seals: (n: number) => `night:${n}:seals`,
  field: (n: number) => `night:${n}:field`,
  result: (n: number) => `night:${n}:result`,
  lb: (n: number) => `lb:night:${n}`,
  lock: (n: number) => `lock:settle:${n}`,
  postLock: (n: number) => `lock:post:${n}`,
  intent: (n: number) => `post-intent:${n}`,
  flairDone: (n: number) => `flair:done:${n}`,
  board: (n: number) => `board:${n}`,
  tries: (n: number) => `tries:${n}`,
  countTries: (n: number) => `tries:count:${n}`,
  flairAt: (n: number) => `flair:post:${n}:at`,
  flairText: (n: number) => `flair:post:${n}:text`,
  stall: (u: string) => `stall:${u}`,
  stats: (u: string) => `user:${u}:stats`,
  streak: (u: string, y: number) => `streak:${u}:${y}`,
  active: "stalls:active",
  sealers: "distinct:sealers",
};
export const KEYS = K;

/** most redditor stalls one night trades (+ the 30 house stalls): bench p50 16.5 ms at 230; this bounds a hostile flood */
export const MAX_REDDITOR_STALLS = 470;
/** how many nights past N a post-close seal may walk to find a night whose close is ahead (a safety bound) */
const MAX_SEAL_WALK = 21;
const FAST_CLOSE_MS = 60_000; // playtest close-every-tick: a night closes 60 s after it opens (next tick settles it)
const RECONCILE_CAP = 8;
/** after RECONCILE_CAP failed tries in a row, the settled flair + board line retry once an hour (every 4th tick), never stop */
const RECONCILE_EVERY = 4;
/** failed counts (one per tick) that may retry a derived write before the night settles without it: 45 min */
const DERIVED_RETRIES = 3;

const defaultSeed = (): Hex => {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return toHex(b);
};

/** SET NX with a unique token, then read back: the token only for the caller that wrote it, else null. */
export async function claim(kv: KV, key: string, ttlSec?: number): Promise<string | null> {
  const token = `${Date.now()}:${Math.random().toString(36).slice(2)}`;
  await kv.set(key, token, { nx: true, ...(ttlSec ? { expiration: new Date(Date.now() + ttlSec * 1000) } : {}) });
  return (await kv.get(key)) === token ? token : null;
}

/** Releases a claim only if we still own it (a slow holder past its TTL never deletes the next holder's lock). */
export async function release(kv: KV, key: string, token: string | null): Promise<void> {
  if (token && (await kv.get(key)) === token) await kv.del(key);
}

export async function readMeta(kv: KV, n: number): Promise<Meta | undefined> {
  const h = await kv.hGetAll(K.meta(n));
  if (!h || !h.status) return undefined;
  return {
    opensAt: Number(h.opensAt),
    closesAt: Number(h.closesAt),
    seedCommit: h.seedCommit as Hex,
    tableId: h.tableId ?? "base",
    postId: h.postId || undefined,
    status: h.status as Meta["status"],
    settleMs: h.settleMs ? Number(h.settleMs) : undefined,
  };
}

const isOverdue = (m: Meta, o: MarketOpts) => o.force === true || o.now >= m.closesAt;

/** "quiet night market", "payday market": the night's payoff table in a title or comment (labels are ALL-CAPS in the UI). */
export const marketName = (tableId?: string) => `${tableLabel(tableId).toLowerCase()} market`;

export const postTitle = (n: number, prev?: StoredResult | null, tableId?: string): string => {
  // every title names the night's market, so eight daily posts never read the same; the "Night n ·" prefix is the lookup key
  const market = marketName(tableId);
  if (n === 1 || !prev) return `Night ${n} · the ${market} opens · be the first awning`;
  if (!prev.lantern) return `Night ${n} · ${market} · be the first awning`;
  if (prev.lantern.house) {
    const k = prev.redditors;
    return `Night ${n} · house stall ${prev.lantern.label} held the lantern · ${k ? `${k} redditor${k === 1 ? "" : "s"} traded` : "be the first awning"} · ${market}`;
  }
  return `Night ${n} · ${prev.lantern.label} held the lantern${prev.lantern.carried ? " · lamp left on" : ""} · ${market}`;
};

/**
 * Opens night n (seed + meta). Safe to repeat and to race: the seed is SET NX and re-read, so every caller derives the
 * same commit from the stored seed, and a crash between the two writes is repaired by the next call.
 */
async function openNight(kv: KV, n: number, closesAtMs: number, o: MarketOpts): Promise<void> {
  if (await kv.exists(K.meta(n))) return;
  await kv.set(K.seed(n), (o.randomSeed ?? defaultSeed)(), { nx: true });
  const seed = (await kv.get(K.seed(n))) as Hex;
  if (await kv.exists(K.meta(n))) return;
  await kv.hSet(K.meta(n), {
    opensAt: String(o.now),
    closesAt: String(closesAtMs),
    seedCommit: seedCommit(seed),
    tableId: tableIdFor(closesAtMs),
    status: "open",
  });
}

async function sealedCount(kv: KV, n: number) {
  return kv.hLen(K.seals(n));
}

/** Ensures night n has a post: post-intent guard + newest-posts lookup, so a retry never makes a second post. */
async function ensurePost(kv: KV, rd: RedditPort, n: number, o: MarketOpts): Promise<string | undefined> {
  const first = await readMeta(kv, n);
  if (!first) return undefined;
  if (first.postId) return first.postId;
  // one creator at a time (install, upgrade, cron, menu can all race here for Night 1)
  const postLock = await claim(kv, K.postLock(n), 120);
  if (!postLock) return undefined;
  try {
    return await createOrRecoverPost(kv, rd, n, o);
  } finally {
    await release(kv, K.postLock(n), postLock);
  }
}

async function createOrRecoverPost(kv: KV, rd: RedditPort, n: number, o: MarketOpts): Promise<string | undefined> {
  const meta = await readMeta(kv, n);
  if (!meta) return undefined;
  if (meta.postId) return meta.postId;
  const prefix = `Night ${n} ·`;
  const fresh = await claim(kv, K.intent(n));
  if (!fresh) {
    const found = await rd.findPost(prefix);
    if (found) {
      await kv.hSet(K.meta(n), { postId: found });
      o.log?.(`POST night-${n} recovered ${found}`);
      return found;
    }
  }
  const prev = n > 1 ? await readResult(kv, n - 1) : null;
  const sealed = await sealedCount(kv, n);
  const postData = {
    night: n,
    sealed,
    redditors: prev?.redditors ?? 0,
    lantern: prev?.lantern?.label ?? null,
    tableId: meta.tableId,
    seedCommit: meta.seedCommit,
  };
  const post = await rd.submitPost({ title: postTitle(n, prev, meta.tableId), postData, entry: "default" });
  await kv.hSet(K.meta(n), { postId: post.id });
  o.log?.(`POST night-${n} created ${post.id}`);
  return post.id;
}

export async function readResult(kv: KV, n: number): Promise<StoredResult | null> {
  const r = await kv.get(K.result(n));
  return r ? (JSON.parse(r) as StoredResult) : null;
}

export async function readField(kv: KV, n: number): Promise<FieldStall[]> {
  const r = await kv.get(K.field(n));
  return r ? (JSON.parse(r) as FieldStall[]) : [];
}

/** field(N) = fresh seals for N ∪ carried redditor stalls from the immutable night:{N-1}:field ∪ the 30 house stalls. */
export async function buildField(kv: KV, n: number, closesAtMs: number, log?: (l: string) => void): Promise<FieldStall[]> {
  const out: FieldStall[] = [];
  const seals = await kv.hGetAll(K.seals(n));
  const prevField = n > 0 ? await readField(kv, n - 1) : [];
  // every closedAt this settle needs, read together (was up to 2 × 470 sequential awaits inside the locked settle)
  const ids = [...new Set([...Object.keys(seals), ...prevField.filter((p) => !p.house && p.userId).map((p) => p.userId!)])];
  const closedOf = new Map(ids.map((u, i) => [u, i]));
  const closedVals = await Promise.all(ids.map((u) => kv.hGet(K.stall(u), "closedAt")));
  const closedAtOf = (u: string) => Number(closedVals[closedOf.get(u)!] ?? 0);
  const sealedUsers = new Set<string>();
  for (const [userId, raw] of Object.entries(seals)) {
    const s = JSON.parse(raw) as { policy: Policy; username: string; sealedAt: number };
    sealedUsers.add(userId);
    // a "Close my stall" tap after this seal and before this night's close keeps it out (same test as carry-over)
    const closedAt = closedAtOf(userId);
    if (closedAt && closedAt > s.sealedAt && closedAt < closesAtMs) continue;
    if (!Policy.safeParse(s.policy).success) {
      log?.(`FIELD night-${n} dropped an invalid stored policy for ${userId}`);
      continue;
    }
    out.push({ id: playerId(userId), policy: s.policy, label: `u/${s.username}`, house: false, carried: false, sealedNight: n, sealedAt: s.sealedAt, userId });
  }
  if (n > 0) {
    for (const prev of prevField) {
      if (prev.house || !prev.userId || sealedUsers.has(prev.userId)) continue;
      if (n - prev.sealedNight >= CARRY_CAP) continue;
      const closedAt = closedAtOf(prev.userId);
      if (closedAt && closedAt > prev.sealedAt && closedAt < closesAtMs) continue;
      out.push({ ...prev, carried: true });
    }
  }
  if (out.length > MAX_REDDITOR_STALLS) {
    // fresh seals first (earliest sealer wins), then the most recently sealed carried stalls
    // sort key: fresh before carried → newer carried (higher sealedNight) first → earlier seal → id (ids are unique)
    const key = (x: FieldStall) => [x.carried ? 1 : 0, x.carried ? -x.sealedNight : 0, x.sealedAt] as const;
    out.sort((a, b) => {
      const ka = key(a), kb = key(b);
      for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    const dropped = out.slice(MAX_REDDITOR_STALLS).map((x) => x.userId);
    log?.(`FIELD night-${n} capped ${out.length} redditor stalls at ${MAX_REDDITOR_STALLS}; dropped ${dropped.length}: ${dropped.slice(0, 20).join(",")}${dropped.length > 20 ? ",…" : ""}`);
    out.length = MAX_REDDITOR_STALLS;
  }
  return [...out, ...houseField()];
}

/** Settles night n (status open → counted): run the engine, write result + field + leaderboard + stats. */
async function countNight(kv: KV, n: number, meta: Meta, o: MarketOpts): Promise<StoredResult> {
  const seed = (await kv.get(K.seed(n))) as Hex | undefined;
  if (!seed) throw new Error(`night ${n}: seed missing`);
  // the field is frozen on the first count: a retry re-runs the same field, whatever arrived since
  const frozen = await kv.get(K.field(n));
  let field: FieldStall[];
  if (frozen) field = JSON.parse(frozen) as FieldStall[];
  else {
    await kv.set(K.field(n), JSON.stringify(await buildField(kv, n, meta.closesAt, o.log)), { nx: true });
    field = JSON.parse((await kv.get(K.field(n)))!) as FieldStall[];
  }
  const { result, policySetHash, settleMs } = runNight(n, seed, field, Date.now, false, meta.tableId);
  const byId = new Map(field.map((s) => [s.id.toLowerCase(), s]));
  const ranking = result.ranking.map((s, i) => ({ id: s.id, coins: s.coins, steals: s.steals, rank: i + 1, house: s.house }));
  const redditorRows = ranking.filter((r) => !r.house);
  const top = redditorRows[0] ?? (n === 0 ? undefined : ranking[0]);
  const topStall = top ? byId.get(top.id.toLowerCase()) : undefined;
  const stored: StoredResult = {
    ranking,
    resultHash: result.resultHash,
    policySetHash,
    tableId: meta.tableId,
    redditors: redditorRows.length,
    house: ranking.length - redditorRows.length,
    lantern: n === 0 || !topStall ? null : { id: topStall.id, label: topStall.label, carried: topStall.carried, house: topStall.house },
  };
  await kv.set(K.result(n), JSON.stringify(stored));
  // derived writes (leaderboard, player records): a transient failure retries the count (per-user idempotent), but after
  // DERIVED_RETRIES failed counts they stop blocking the night — a deterministic error must never hold the market forever
  const attempt = await kv.incrBy(K.countTries(n), 1);
  let derivedErr: unknown = null;
  try {
    if (redditorRows.length) {
      await kv.zAdd(K.lb(n), ...redditorRows.map((r, i) => ({ member: byId.get(r.id.toLowerCase())!.userId!, score: i + 1 })));
    }
  } catch (e) {
    derivedErr ??= e;
  }
  // per-user idempotent: a retry after a crash mid-loop finishes the rest and never counts anyone twice
  for (const [i, r] of redditorRows.entries()) {
    try {
      const u = byId.get(r.id.toLowerCase())!.userId!;
      const st = await kv.hGetAll(K.stats(u));
      if (st.lastNight === String(n)) continue;
      const rank = i + 1;
      const best = st.bestRank ? Math.min(Number(st.bestRank), rank) : rank;
      await kv.hSet(K.stats(u), {
        nights: String(Number(st.nights ?? 0) + 1),
        bestRank: String(best),
        lanterns: String(Number(st.lanterns ?? 0) + (rank === 1 ? 1 : 0)),
        lastRank: String(rank),
        lastNight: String(n),
      });
    } catch (e) {
      derivedErr ??= e;
    }
  }
  if (derivedErr && attempt <= DERIVED_RETRIES) throw derivedErr;
  if (derivedErr) o.log?.(`DERIVED night-${n} leaderboard/player records incomplete after ${attempt} counts, settling anyway: ${msg(derivedErr)}`);
  await kv.hSet(K.meta(n), { status: "counted", settleMs: String(settleMs) });
  o.log?.(
    `EVIDENCE night-${n} ${JSON.stringify({
      field: ranking.length,
      redditors: stored.redditors,
      house: stored.house,
      resultHash: stored.resultHash,
      policySetHash,
      settleMs,
      seed,
      seedCommit: meta.seedCommit,
      closesAt: new Date(meta.closesAt).toISOString(),
      settledAt: new Date(o.now).toISOString(),
    })}`,
  );
  return stored;
}

/** Best-effort, each step its own try: open-night flair, last settled night's flair + board line. */
export async function reconcile(kv: KV, rd: RedditPort, n: number, o: MarketOpts, notes: string[]): Promise<void> {
  if (n >= 1) {
    try {
      await ensurePost(kv, rd, n, o);
    } catch (e) {
      notes.push(`ensurePost(${n}) failed: ${msg(e)}`);
    }
    try {
      const meta = await readMeta(kv, n);
      const text = `NIGHT ${n} · ${await sealedCount(kv, n)} SEALED`;
      if (meta?.postId && (await kv.get(K.flairText(n))) !== text) {
        await rd.setPostFlair(meta.postId, text);
        await kv.set(K.flairText(n), text);
      }
    } catch (e) {
      notes.push(`openFlair(${n}) failed: ${msg(e)}`);
    }
  }
  const m = n - 1;
  if (m < 1) return;
  const meta = await readMeta(kv, m);
  if (!meta || meta.status !== "settled" || !meta.postId) return;
  const needFlair = !(await kv.exists(K.flairDone(m)));
  const needBoard = !(await kv.exists(K.board(m)));
  if (!needFlair && !needBoard) return;
  const tries = await kv.incrBy(K.tries(m), 1);
  if (tries > RECONCILE_CAP && (tries - RECONCILE_CAP) % RECONCILE_EVERY !== 0) {
    if (tries === RECONCILE_CAP + 1) o.log?.(`RECONCILE night-${m} slowed to hourly after ${RECONCILE_CAP} tries (flair:${needFlair} board:${needBoard})`);
    return;
  }
  if (needFlair) {
    try {
      await rd.setPostFlair(meta.postId, `NIGHT ${m} · SETTLED`);
      await kv.set(K.flairDone(m), "1");
    } catch (e) {
      notes.push(`settledFlair(${m}) failed: ${msg(e)}`);
    }
  }
  if (needBoard && (await claim(kv, K.board(m)))) {
    let comment: { id: string } | undefined;
    try {
      const res = await readResult(kv, m);
      const holder = !res?.lantern ? "the house held the lantern" : res.lantern.house ? `house stall ${res.lantern.label} held the lantern` : `${res.lantern.label} held the lantern`;
      comment = await rd.comment(meta.postId, `Night ${m} settled (${marketName(res?.tableId ?? meta.tableId)}) · ${res?.redditors ?? 0} redditor${res?.redditors === 1 ? "" : "s"} + ${res?.house ?? 30} house · ${holder} · the replay is in the post`);
    } catch (e) {
      await kv.del(K.board(m)); // only a failed comment releases the claim; it has no TTL, so a lost id write never re-posts
      notes.push(`board(${m}) failed: ${msg(e)}`);
    }
    if (comment) {
      // the comment exists: never post it again, even if storing its id fails
      await kv.set(K.board(m), comment.id).catch((e) => notes.push(`board(${m}) id not stored: ${msg(e)}`));
    }
  }
}

const msg = (e: unknown) => String((e as Error)?.message ?? e).slice(0, 200);

/** Install / first tick: Night 0 house rehearsal, market:anchor, Night 1 open (its post is made by ensurePost). */
export async function bootstrap(kv: KV, o: MarketOpts): Promise<number> {
  let anchor = Number((await kv.get(K.anchor)) ?? 0);
  if (!anchor) {
    await kv.set(K.anchor, String(o.closeEveryTick ? o.now + FAST_CLOSE_MS : anchorFor(o.now)), { nx: true });
    anchor = Number(await kv.get(K.anchor));
  }
  // Night 0: a labelled house-only rehearsal so Night 1 has a "last night".
  await openNight(kv, 0, Math.min(o.now, anchor - 86_400_000), o);
  const m0 = await readMeta(kv, 0);
  if (m0 && m0.status === "open") {
    const lock0 = await claim(kv, K.lock(0), 600);
    if (lock0 !== null) {
      try {
        await countNight(kv, 0, m0, o);
        await kv.hSet(K.meta(0), { status: "settled" });
      } finally {
        await release(kv, K.lock(0), lock0); // a failed count retries on the next tick instead of waiting out the TTL
      }
    }
  }
  await openNight(kv, 1, anchor, o);
  await kv.set(K.current, "1", { nx: true });
  return Number(await kv.get(K.current));
}

/** One scheduler tick (close cron, the 15-minute catch-up, the mod menu "open today now"). Idempotent. */
export async function tick(kv: KV, rd: RedditPort, o: MarketOpts): Promise<TickReport> {
  const notes: string[] = [];
  let bootstrapped = false;
  let n = Number((await kv.get(K.current)) ?? 0);
  if (!n) {
    n = await bootstrap(kv, o);
    bootstrapped = true;
  }
  // self-heal: a tick that died between "settled" and "advance" leaves night:current behind
  for (let guard = 0; guard < 400; guard++) {
    const m = await readMeta(kv, n);
    if (m?.status !== "settled") break;
    n += 1;
    await kv.set(K.current, String(n));
    notes.push(`self-heal: night:current → ${n}`);
  }
  if (n <= 2 && !bootstrapped && (await readMeta(kv, 0))?.status === "open") {
    // repair: a racing bootstrap advanced night:current while the one counting the Night-0 rehearsal failed.
    // The rehearsal is only last night's replay on Night 1: its failure must never hold the live market.
    try {
      await bootstrap(kv, o);
      notes.push("repair: re-ran the Night-0 rehearsal");
    } catch (e) {
      notes.push(`repair: Night-0 rehearsal still failing: ${msg(e)}`);
    }
  }
  if (!(await kv.exists(K.meta(n)))) {
    // repair: a crash between advancing night:current and writing the night's meta
    const anchor = Number((await kv.get(K.anchor)) ?? 0);
    await openNight(kv, n, o.closeEveryTick || !anchor ? o.now + FAST_CLOSE_MS : closeOf(anchor, n), o);
    notes.push(`repair: opened missing night ${n}`);
  }
  await reconcile(kv, rd, n, o, notes);
  const meta = await readMeta(kv, n);
  if (!meta) {
    notes.push(`night ${n} has no meta`);
    return { action: bootstrapped ? "bootstrapped" : "idle", night: n, notes };
  }
  if (!isOverdue(meta, o) || meta.status === "settled") {
    return { action: bootstrapped ? "bootstrapped" : "idle", night: n, postId: meta.postId, notes };
  }
  const lock = await claim(kv, K.lock(n), 600);
  if (!lock) return { action: "locked", night: n, notes };
  let postId: string | undefined;
  try {
    const again = await readMeta(kv, n);
    if (!again || again.status === "settled") return { action: "locked", night: n, notes };
    if (again.status === "open") await countNight(kv, n, again, o);

    const anchor = Number((await kv.get(K.anchor)) ?? 0);
    const nextClose = o.closeEveryTick ? o.now + FAST_CLOSE_MS : closeOf(anchor, n + 1);
    await openNight(kv, n + 1, nextClose, o);
    // the loop advances only once the next night's post exists (a failing submitCustomPost holds the loop at n by design)
    postId = await ensurePost(kv, rd, n + 1, o);
    if (!postId || !(await kv.exists(K.meta(n + 1)))) throw new Error(`night ${n + 1}: no post yet, holding at night ${n}`);
    await kv.hSet(K.meta(n), { status: "settled" });
    await kv.set(K.current, String(n + 1));
  } finally {
    // a failed step releases the lock so the next 15-minute tick retries at once; per-step guards make the retry safe
    await release(kv, K.lock(n), lock);
  }
  await reconcile(kv, rd, n + 1, o, notes);
  return { action: "settled", night: n + 1, settled: n, opened: n + 1, postId, notes };
}

export type SealResult = { night: number; counting: boolean; streakDay: number; from: number };

/** Seal (or re-seal) my stall. After the close it goes to night N+1 — never refused. */
export async function seal(
  kv: KV,
  userId: string,
  username: string,
  policy: Policy,
  o: MarketOpts,
): Promise<SealResult> {
  const n = Number((await kv.get(K.current)) ?? 0);
  if (!n) throw new Error("market not open yet");
  const meta = await readMeta(kv, n);
  const counting = !meta || meta.status !== "open" || isOverdue(meta, o);
  let target = counting ? n + 1 : n;
  let close = meta?.closesAt ?? o.now;
  if (target !== n) {
    // the first night after n whose close is still ahead: during a scheduler backlog N+1 may already be past its close
    // (it settles on the next tick), so a seal does not land in a night that closed before it was made
    const anchor = Number((await kv.get(K.anchor)) ?? 0);
    for (;;) {
      const nextMeta = await readMeta(kv, target);
      close = nextMeta?.closesAt ?? (o.closeEveryTick ? o.now + FAST_CLOSE_MS : closeOf(anchor, target));
      // no stored meta and no anchor (pre-bootstrap / self-heal pending): keep N+1 with a near close, as tick does
      if (!nextMeta && !anchor && !o.closeEveryTick) { close = o.now + FAST_CLOSE_MS; break; }
      if (close > o.now || target >= n + MAX_SEAL_WALK) break; // bounded: a backlog over MAX_SEAL_WALK nights cannot happen on a 15-min cron
      target++;
    }
  }
  const sealedAt = o.now;
  const entry = JSON.stringify({ policy, username, sealedAt });
  await kv.hSet(K.seals(target), { [userId]: entry });
  let finalTarget = target;
  if (target === n) {
    // the settle may have read seals(n) while we were writing: re-check on a fresh clock, and if the night is now
    // overdue, also seal for n+1 (if night n picked it up too, it simply trades in both, like a carried stall)
    const fresh = await readMeta(kv, n);
    const later = { ...o, now: (o.clock ?? (() => o.now))() };
    if (!fresh || fresh.status !== "open" || isOverdue(fresh, later) || (await kv.exists(K.field(n)))) {
      await kv.hSet(K.seals(n + 1), { [userId]: entry });
      finalTarget = n + 1;
      const nextMeta = await readMeta(kv, n + 1);
      const anchor = Number((await kv.get(K.anchor)) ?? 0);
      const nextClose = nextMeta?.closesAt ?? (o.closeEveryTick ? later.now + FAST_CLOSE_MS : closeOf(anchor, n + 1));
      // night n may still have picked the seal up: keep its streak day too
      const first = streakSlot(close);
      // bookkeeping after both seals are written: never turn a sealed stall into a reported failure
      await kv.bitfield(K.streak(userId, first.year), "set", "u1", first.day, 1).catch((e) => o.log?.(`SEAL streak day not set: ${msg(e)}`));
      close = nextClose;
    }
  }
  // the commit point is the seals hash (buildField reads it): what follows is bookkeeping, and a failure there must not
  // turn a stall that is already in the market into a reported failure
  const { year, day } = streakSlot(close);
  try {
    await kv.hSet(K.stall(userId), { policy: JSON.stringify(policy), username, lastSealedNight: String(finalTarget) });
    await kv.zAdd(K.active, { member: userId, score: finalTarget });
    await kv.hSet(K.sealers, { [userId]: String(sealedAt) });
    await kv.bitfield(K.streak(userId, year), "set", "u1", day, 1);
  } catch (e) {
    o.log?.(`SEAL bookkeeping incomplete for night ${finalTarget} (the stall is sealed): ${msg(e)}`);
  }
  // from = the market's current night at seal time: the one being counted when `counting` (copy never guesses night - 1)
  return { night: finalTarget, counting: counting || finalTarget !== target, streakDay: day, from: n };
}

/** Close my stall: in no night that closes after now. */
export async function closeStall(kv: KV, userId: string, o: MarketOpts): Promise<void> {
  const n = Number((await kv.get(K.current)) ?? 0);
  await kv.hSet(K.stall(userId), { closedAt: String(o.now) });
  await kv.zRem(K.active, [userId]);
  if (n) {
    const meta = await readMeta(kv, n);
    // night n leaves only while it is still open; once closed (counting), the tap affects n+1 onward
    if (meta && meta.status === "open" && !isOverdue(meta, o)) await kv.hDel(K.seals(n), [userId]);
    // a backlog seal may sit past n+1 (seal walks forward): clear every future night up to its last seal
    const lastSealed = Number((await kv.hGet(K.stall(userId), "lastSealedNight")) ?? 0);
    for (let m = n + 1; m <= Math.max(n + 1, Math.min(lastSealed, n + MAX_SEAL_WALK)); m++) await kv.hDel(K.seals(m), [userId]);
  }
}

/** Live state for /api/init: never the post's creation-time snapshot. */
export async function initState(kv: KV, userId: string | undefined, o: MarketOpts) {
  const n = Number((await kv.get(K.current)) ?? 0);
  const meta = n ? await readMeta(kv, n) : undefined;
  const last = n ? await readResult(kv, n - 1) : null;
  const lastMeta = n ? await readMeta(kv, n - 1) : undefined;
  let me: Record<string, unknown> | null = null;
  if (userId) {
    const stall = await kv.hGetAll(K.stall(userId));
    const stats = await kv.hGetAll(K.stats(userId));
    const sealedTonight = n ? Boolean(await kv.hGet(K.seals(n), userId)) : false;
    // the next night this stall is sealed for: n+1, or later when a backlog seal walked forward
    const nextTarget = Math.max(n + 1, Number(stall.lastSealedNight ?? 0));
    const sealedNext = n ? Boolean(await kv.hGet(K.seals(nextTarget), userId)) : false;
    let lastRank: number | null = null;
    if (last) {
      const pid = playerId(userId).toLowerCase();
      const row = last.ranking.find((r) => r.id.toLowerCase() === pid);
      lastRank = row ? row.rank : null;
    }
    me = {
      sealedTonight,
      sealedNext,
      lastSealedNight: stall.lastSealedNight ? Number(stall.lastSealedNight) : null,
      policy: stall.policy ? JSON.parse(stall.policy) : null,
      stats,
      lastRank,
    };
  }
  return {
    night: n,
    status: meta?.status ?? null,
    closesAt: meta?.closesAt ?? null,
    counting: meta ? meta.status !== "open" || isOverdue(meta, o) : false,
    sealed: n ? await sealedCount(kv, n) : 0,
    seedCommit: meta?.seedCommit ?? null,
    tableId: meta?.tableId ?? "base",
    postId: meta?.postId ?? null,
    last: last
      ? {
          night: n - 1,
          redditors: last.redditors,
          house: last.house,
          lantern: last.lantern,
          resultHash: last.resultHash,
          settleMs: lastMeta?.settleMs ?? null,
        }
      : null,
    me,
    now: o.now,
  };
}

/** Public night record once it is counted or settled (the seed is revealed with it). */
export async function nightRecord(kv: KV, n: number) {
  const meta = await readMeta(kv, n);
  if (!meta) return { status: 404 as const };
  if (meta.status === "open") return { status: 403 as const };
  const [seed, field, result] = await Promise.all([kv.get(K.seed(n)), readField(kv, n), readResult(kv, n)]);
  const pub = publicField(field);
  return { status: 200 as const, body: { night: n, meta, seed, field: pub, result } };
}

/** Public view of a field: no Reddit user ids or seal timestamps (enough to re-run the night). */
export const publicField = (field: FieldStall[]) => field.map(({ userId: _u, sealedAt: _s, ...rest }) => rest);

/** Evidence check: the stored result re-runs to the same hash from the public field + revealed seed. */
export function verifyNight(n: number, seed: Hex, field: FieldStall[], expectedHash: Hex, tableId?: string): boolean {
  return runNight(n, seed, field, Date.now, false, tableId).result.resultHash === expectedHash;
}

