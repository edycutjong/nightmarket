import { describe, expect, test } from "vitest";
import { FakeKV, FakeReddit, seq } from "./fakes.ts";
import {
  KEYS,
  marketName,
  postTitle,
  MAX_REDDITOR_STALLS,
  closeStall,
  initState,
  nightRecord,
  readField,
  readMeta,
  readResult,
  reconcile,
  seal,
  tick,
  verifyNight,
  type MarketOpts,
} from "../market.ts";
import { isPlaytestSub } from "../guards.ts";
import { TABLES } from "../../shared/tables.ts";
import { CARRY_CAP, DAY_MS, anchorFor, playerId, practiceId, presetPolicy, streakSlot } from "../../shared/night.ts";
import type { Hex } from "viem";

// Fri 27 Nov 2026 12:00 UTC → Night 1 closes Sat 28 Nov 08:00 UTC (first 08:00 ≥ 12 h later)
const T0 = Date.UTC(2026, 10, 27, 12, 0);
const mk = () => {
  const kv = new FakeKV();
  const rd = new FakeReddit();
  const randomSeed = seq();
  const logs: string[] = [];
  const o = (now: number, extra: Partial<MarketOpts> = {}): MarketOpts => ({ now, randomSeed, log: (l) => logs.push(l), ...extra });
  return { kv, rd, o, logs };
};

describe("(a) bootstrap on an empty market", () => {
  test("Night 0 house rehearsal settles, anchor set, Night 1 opens with one post", async () => {
    const { kv, rd, o } = mk();
    const r = await tick(kv, rd, o(T0));
    expect(r.action).toBe("bootstrapped");
    expect(await kv.get(KEYS.current)).toBe("1");
    expect(Number(await kv.get(KEYS.anchor))).toBe(Date.UTC(2026, 10, 28, 8));
    const r0 = await readResult(kv, 0);
    expect(r0?.redditors).toBe(0);
    expect(r0?.house).toBe(30);
    expect(r0?.lantern).toBeNull();
    expect((await readMeta(kv, 0))?.status).toBe("settled");
    expect(rd.posts).toHaveLength(1);
    expect(rd.posts[0].title).toBe("Night 1 · the lantern sale market opens · be the first awning");
    expect(rd.posts[0].flair).toBe("NIGHT 1 · 0 SEALED");
    expect(Object.keys(rd.posts[0].postData).sort()).toEqual(["lantern", "night", "redditors", "sealed", "seedCommit", "tableId"]);
    // a second tick (cron + install racing) never makes a second Night 1 post
    const r2 = await tick(kv, rd, o(T0 + 60_000));
    expect(r2.action).toBe("idle");
    expect(rd.posts).toHaveLength(1);
  });

  test("anchor: first 08:00 UTC at least 12 h after install", () => {
    expect(anchorFor(Date.UTC(2026, 10, 27, 19, 59))).toBe(Date.UTC(2026, 10, 28, 8));
    expect(anchorFor(Date.UTC(2026, 10, 27, 20, 1))).toBe(Date.UTC(2026, 10, 29, 8));
  });
});

describe("(b) not overdue", () => {
  test("idle tick settles nothing but reconciles the live sealed count into flair", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    await seal(kv, "t2_ana", "ana", presetPolicy("haggler"), o(T0 + 1000));
    const r = await tick(kv, rd, o(T0 + 15 * 60_000));
    expect(r.action).toBe("idle");
    expect((await readMeta(kv, 1))?.status).toBe("open");
    expect(rd.posts[0].flair).toBe("NIGHT 1 · 1 SEALED");
  });
});

describe("(c) overdue settle", () => {
  test("settles Night 1 on real seals, opens Night 2 with a lantern title, board line + flair, recompute matches", async () => {
    const { kv, rd, o, logs } = mk();
    await tick(kv, rd, o(T0));
    await seal(kv, "t2_ana", "ana", presetPolicy("haggler"), o(T0 + 1000));
    await seal(kv, "t2_bob", "bob", presetPolicy("pickpocket"), o(T0 + 2000));
    const close = Date.UTC(2026, 10, 28, 8);
    const r = await tick(kv, rd, o(close + 5_000));
    expect(r).toMatchObject({ action: "settled", settled: 1, opened: 2 });
    expect(await kv.get(KEYS.current)).toBe("2");
    const res = (await readResult(kv, 1))!;
    expect(res.redditors).toBe(2);
    expect(res.house).toBe(30);
    expect(res.ranking).toHaveLength(32);
    expect(res.lantern && ["u/ana", "u/bob"]).toContain(res.lantern!.label);
    expect((await readMeta(kv, 1))?.status).toBe("settled");
    const m2 = (await readMeta(kv, 2))!;
    expect(m2.closesAt).toBe(close + DAY_MS);
    expect(rd.posts[0].title).toBe(`Night 2 · ${res.lantern!.label} held the lantern · quiet night market`);
    expect(rd.posts[1].flair).toBe("NIGHT 1 · SETTLED");
    expect(rd.comments).toHaveLength(1);
    expect(rd.comments[0].text).toMatch(/^Night 1 settled \(lantern sale market\) · 2 redditors \+ 30 house · u\/(ana|bob) held the lantern/);
    expect(logs.some((l) => l.startsWith("EVIDENCE night-1 "))).toBe(true);
    // the public record re-runs to the same hash
    const rec = await nightRecord(kv, 1);
    expect(rec.status).toBe(200);
    const seed = (await kv.get(KEYS.seed(1))) as Hex;
    expect(verifyNight(1, seed, await readField(kv, 1), res.resultHash, (await readMeta(kv, 1))!.tableId)).toBe(true);
    // stats + leaderboard, house excluded
    expect(kv.z.get(KEYS.lb(1))?.size).toBe(2);
    expect((await kv.hGetAll(KEYS.stats("t2_ana"))).nights).toBe("1");
  });

  test("an open night is not public; seed revealed only after the close", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    expect((await nightRecord(kv, 1)).status).toBe(403);
    expect((await nightRecord(kv, 99)).status).toBe(404);
  });

  test("a night with zero redditors: the house holds the lantern", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    await tick(kv, rd, o(Date.UTC(2026, 10, 28, 8, 1)));
    const r1 = await readResult(kv, 1);
    expect(r1?.lantern?.house).toBe(true);
    // a fresh title every night: the house stall's own name + tonight's market, never a repeated stock line
    expect(rd.posts[0].title).toBe(`Night 2 · house stall ${r1!.lantern!.label} held the lantern · be the first awning · quiet night market`);
    expect(rd.comments[0].text).toBe(`Night 1 settled (lantern sale market) · 0 redditors + 30 house · house stall ${r1!.lantern!.label} held the lantern · the replay is in the post`);
  });

  test("a leaderboard write that keeps failing never holds the night (derived writes are best-effort)", async () => {
    const { kv, rd, o, logs } = mk();
    await tick(kv, rd, o(T0));
    await seal(kv, "t2_ana", "ana", presetPolicy("haggler"), o(T0 + 60_000));
    kv.fault = { op: "zAdd", key: /^lb:night:1$/, times: 100 };
    // three ticks retry the count (a transient error heals here), the fourth settles without the leaderboard
    for (let i = 0; i < 3; i++) await expect(tick(kv, rd, o(Date.UTC(2026, 10, 28, 8, 1 + 15 * i)))).rejects.toThrow(/injected zAdd/);
    expect(await kv.get(KEYS.current)).toBe("1");
    const r = await tick(kv, rd, o(Date.UTC(2026, 10, 28, 8, 46)));
    expect(r.action).toBe("settled");
    expect((await readMeta(kv, 1))?.status).toBe("settled");
    expect(await kv.get(KEYS.current)).toBe("2");
    expect(logs.some((l) => l.startsWith("DERIVED night-1 leaderboard/player records incomplete after 4 counts"))).toBe(true);
  });

  test("a failed Night-0 rehearsal count releases its lock: the next tick settles it", async () => {
    const { kv, rd, o } = mk();
    kv.fault = { op: "set", key: /^night:0:result$/, times: 1 };
    await expect(tick(kv, rd, o(T0))).rejects.toThrow(/injected set/);
    await tick(kv, rd, o(T0 + 60_000));
    expect((await readMeta(kv, 0))?.status).toBe("settled");
    expect(await kv.get(KEYS.current)).toBe("1");
  });

  test("every weekday market reads cleanly in a title or comment (no 'quiet night night')", () => {
    for (const k of Object.keys(TABLES)) {
      const m = marketName(k);
      expect(m).toBe(`${TABLES[k as keyof typeof TABLES].label.toLowerCase()} market`);
      expect(m).not.toMatch(/night night|market market/);
    }
  });

  test("post titles read cleanly for all seven markets (lowercase market name, no stock repeats)", () => {
    for (const k of Object.keys(TABLES)) {
      const first = postTitle(1, null, k);
      const house = postTitle(4, { redditors: 2, lantern: { id: "0x1" as Hex, label: "Sleepy Cat Café", carried: false, house: true } } as never, k);
      const red = postTitle(4, { redditors: 2, lantern: { id: "0x2" as Hex, label: "u/ana", carried: true, house: false } } as never, k);
      for (const t of [first, house, red]) {
        expect(t).toMatch(/^Night \d+ · /);
        expect(t).toContain(marketName(k));
        expect(t).not.toMatch(/[A-Z]{3,}/); // no ALL-CAPS label shouting in a title
        expect(t).not.toMatch(/market .*market/);
      }
    }
  });

  test("Night-0 repair: a rehearsal left open after night:current advanced is settled by the next tick", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    await kv.hSet(KEYS.meta(0), { status: "open" }); // as if a racing bootstrap set current = 1 while the count failed
    await kv.del(KEYS.lock(0));
    const r = await tick(kv, rd, o(T0 + 15 * 60_000));
    expect(r.notes).toContain("repair: re-ran the Night-0 rehearsal");
    expect((await readMeta(kv, 0))?.status).toBe("settled");
  });

  test("Night-0 repair that keeps failing never holds the live market", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    await seal(kv, "t2_ana", "ana", presetPolicy("haggler"), o(T0 + 60_000));
    await kv.hSet(KEYS.meta(0), { status: "open" });
    await kv.del(KEYS.lock(0));
    kv.fault = { op: "set", key: /^night:0:result$/, times: 100 };
    const r = await tick(kv, rd, o(Date.UTC(2026, 10, 28, 8, 1)));
    expect(r.action).toBe("settled"); // Night 1 settled and Night 2 opened anyway
    expect(r.notes.some((x) => x.startsWith("repair: Night-0 rehearsal still failing"))).toBe(true);
  });

  test("the open post's flair is written only when its sealed count changes", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    const after1 = rd.flairWrites;
    await tick(kv, rd, o(T0 + 15 * 60_000));
    await tick(kv, rd, o(T0 + 30 * 60_000));
    expect(rd.flairWrites).toBe(after1);
    await seal(kv, "t2_ana", "ana", presetPolicy("haggler"), o(T0 + 31 * 60_000));
    await tick(kv, rd, o(T0 + 45 * 60_000));
    expect(rd.flairWrites).toBe(after1 + 1);
  });
});

describe("(d) post-intent recovery", () => {
  test("a post created but whose id was lost is looked up, never duplicated", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    rd.loseNextId = true;
    const close = Date.UTC(2026, 10, 28, 8);
    await tick(kv, rd, o(close + 1000)).catch(() => undefined);
    expect(rd.posts.filter((p) => p.title.startsWith("Night 2 ·"))).toHaveLength(1);
    expect(await kv.get(KEYS.current)).toBe("1"); // loop held: the post id was not stored
    const r = await tick(kv, rd, o(close + 16 * 60_000));
    expect(r.action).toBe("settled");
    expect(rd.posts.filter((p) => p.title.startsWith("Night 2 ·"))).toHaveLength(1);
    expect((await readMeta(kv, 2))?.postId).toBe(rd.posts.find((p) => p.title.startsWith("Night 2 ·"))!.id);
  });

  test("submitCustomPost failing holds the loop at N; the retry does not re-run the night", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    await seal(kv, "t2_ana", "ana", presetPolicy("haggler"), o(T0 + 1000));
    rd.failSubmit = 1;
    const close = Date.UTC(2026, 10, 28, 8);
    await expect(tick(kv, rd, o(close + 1000))).rejects.toThrow(/submitCustomPost/);
    expect((await readMeta(kv, 1))?.status).toBe("counted");
    const hash1 = (await readResult(kv, 1))!.resultHash;
    expect(await kv.get(KEYS.lock(1))).toBeUndefined(); // the failed tick released its lock
    const r = await tick(kv, rd, o(close + 16 * 60_000));
    expect(r.action).toBe("settled");
    expect((await readResult(kv, 1))!.resultHash).toBe(hash1);
    expect(kv.z.get(KEYS.lb(1))?.size).toBe(1);
    expect((await kv.hGetAll(KEYS.stats("t2_ana"))).nights).toBe("1"); // stats applied once
  });
});

describe("(e) self-heal", () => {
  test("status settled while night:current still points at it → advance", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    await tick(kv, rd, o(Date.UTC(2026, 10, 28, 8, 1)));
    await kv.set(KEYS.current, "1"); // a tick died between "settled" and "advance"
    const r = await tick(kv, rd, o(Date.UTC(2026, 10, 28, 9)));
    expect(r.night).toBe(2);
    expect(r.notes.join()).toMatch(/self-heal/);
    expect(rd.posts.filter((p) => p.title.startsWith("Night 2 ·"))).toHaveLength(1);
  });
});

describe("(f) settle lock", () => {
  test("a held lock means another tick owns the settle", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    await kv.set(KEYS.lock(1), "someone-else");
    const r = await tick(kv, rd, o(Date.UTC(2026, 10, 28, 8, 1)));
    expect(r.action).toBe("locked");
    expect((await readMeta(kv, 1))?.status).toBe("open");
  });
});

describe("(g) board line claim", () => {
  test("a failed comment releases the claim and the next tick posts exactly one", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    rd.failComment = 1;
    await tick(kv, rd, o(Date.UTC(2026, 10, 28, 8, 1)));
    expect(rd.comments).toHaveLength(0);
    expect(await kv.get(KEYS.board(1))).toBeUndefined();
    await tick(kv, rd, o(Date.UTC(2026, 10, 28, 8, 16)));
    await tick(kv, rd, o(Date.UTC(2026, 10, 28, 8, 31)));
    expect(rd.comments).toHaveLength(1);
    expect(await kv.get(KEYS.board(1))).toBe(rd.comments[0].id);
  });

  test("concurrent reconciles: only the claimant comments", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    rd.failComment = 1;
    await tick(kv, rd, o(Date.UTC(2026, 10, 28, 8, 1)));
    await Promise.all([reconcile(kv, rd, 2, o(Date.UTC(2026, 10, 28, 9)), []), reconcile(kv, rd, 2, o(Date.UTC(2026, 10, 28, 9)), [])]);
    expect(rd.comments).toHaveLength(1);
  });

  test("reconcile slows to hourly after 8 failed tries and keeps retrying", async () => {
    const { kv, rd, o, logs } = mk();
    await tick(kv, rd, o(T0));
    rd.failComment = 100;
    for (let i = 0; i < 11; i++) await tick(kv, rd, o(Date.UTC(2026, 10, 28, 8, 1) + i * 15 * 60_000));
    expect(rd.failComment).toBe(100 - 8);
    expect(logs.some((l) => l.startsWith("RECONCILE night-1 slowed to hourly"))).toBe(true);
    rd.failComment = 0; // Reddit recovers: the next hourly retry posts the board line once
    await tick(kv, rd, o(Date.UTC(2026, 10, 28, 8, 1) + 11 * 15 * 60_000));
    expect(rd.comments).toHaveLength(1);
  });
});

describe("(h) carry-over, re-seal while counting, close", () => {
  const close1 = Date.UTC(2026, 10, 28, 8);
  test("a sealed stall trades again next night (lamp left on) until re-sealed", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    await seal(kv, "t2_ana", "ana", presetPolicy("haggler"), o(T0 + 1000));
    await tick(kv, rd, o(close1 + 1000));
    await tick(kv, rd, o(close1 + DAY_MS + 1000));
    const f2 = await readField(kv, 2);
    const ana = f2.find((s) => s.userId === "t2_ana")!;
    expect(ana.carried).toBe(true);
    expect(ana.sealedNight).toBe(1);
    expect(rd.posts[0].title).toBe("Night 3 · u/ana held the lantern · lamp left on · opening bell market");
  });

  test("re-seal while counting: Night N keeps the old policy, N+1 gets the new", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    await seal(kv, "t2_ana", "ana", presetPolicy("haggler"), o(T0 + 1000));
    const s = await seal(kv, "t2_ana", "ana", presetPolicy("pickpocket"), o(close1 + 500)); // after close, before the tick
    expect(s).toMatchObject({ night: 2, counting: true });
    await tick(kv, rd, o(close1 + 1000));
    expect((await readField(kv, 1)).find((x) => x.userId === "t2_ana")!.policy.name).toBe("haggler");
    await tick(kv, rd, o(close1 + DAY_MS + 1000));
    const a2 = (await readField(kv, 2)).find((x) => x.userId === "t2_ana")!;
    expect(a2.policy.name).toBe("pickpocket");
    expect(a2.carried).toBe(false);
  });

  test("closing a stall removes it from every night that closes after the tap", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    await seal(kv, "t2_ana", "ana", presetPolicy("haggler"), o(T0 + 1000));
    await tick(kv, rd, o(close1 + 1000));
    await closeStall(kv, "t2_ana", o(close1 + 60_000));
    await tick(kv, rd, o(close1 + DAY_MS + 1000));
    expect((await readField(kv, 2)).some((x) => x.userId === "t2_ana")).toBe(false);
    // re-seal after closing brings it back
    await seal(kv, "t2_ana", "ana", presetPolicy("steady-hand"), o(close1 + DAY_MS + 60_000));
    await tick(kv, rd, o(close1 + 2 * DAY_MS + 1000));
    expect((await readField(kv, 3)).some((x) => x.userId === "t2_ana")).toBe(true);
  });

  test(`carry-over stops after ${CARRY_CAP} nights`, async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    await seal(kv, "t2_ana", "ana", presetPolicy("haggler"), o(T0 + 1000));
    for (let n = 1; n <= CARRY_CAP + 1; n++) await tick(kv, rd, o(close1 + (n - 1) * DAY_MS + 1000));
    expect((await readField(kv, CARRY_CAP)).some((x) => x.userId === "t2_ana")).toBe(true);
    expect((await readField(kv, CARRY_CAP + 1)).some((x) => x.userId === "t2_ana")).toBe(false);
  });
});

describe("seal, streak, init, identity", () => {
  test("seal sets the streak bit at the close's day-of-year and init reads live state", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    await seal(kv, "t2_ana", "ana", presetPolicy("tit-for-tat"), o(T0 + 1000));
    const { year, day } = streakSlot(Date.UTC(2026, 10, 28, 8));
    expect(day).toBe(331);
    expect(await kv.bitfield(`streak:t2_ana:${year}`, "get", "u1", day)).toEqual([1]);
    const s = await initState(kv, "t2_ana", o(T0 + 2000));
    expect(s).toMatchObject({ night: 1, sealed: 1, counting: false, me: { sealedTonight: true } });
    const anon = await initState(kv, undefined, o(T0 + 2000));
    expect(anon.me).toBeNull();
    expect(anon.last?.night).toBe(0);
  });

  test("ids: player id is keyed by t2 id only; one shared practice id per night", () => {
    expect(playerId("t2_abc")).toBe(playerId("t2_abc"));
    expect(playerId("t2_abc")).not.toBe(playerId("t2_abd"));
    expect(playerId("t2_abc")).toMatch(/^0x[0-9a-f]{40}$/);
    expect(practiceId(7)).toBe(practiceId(7));
    expect(practiceId(7)).not.toBe(practiceId(8));
  });

  test("presets map onto Semalam's own policies with the market names", () => {
    expect(presetPolicy("haggler").opening).toBe("SHARE");
    expect(presetPolicy("steady-hand").rules).toEqual([]);
    expect(presetPolicy("pickpocket").rules[0]).toMatchObject({ if: "partner_richer", then: "STEAL" });
    expect(presetPolicy("tit-for-tat").default).toBe("SHARE");
  });

  test("playtest close-every-tick: a tick ≥ 60 s after open closes the night", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0, { closeEveryTick: true }));
    expect((await tick(kv, rd, o(T0 + 30_000, { closeEveryTick: true }))).action).toBe("idle");
    const r = await tick(kv, rd, o(T0 + 15 * 60_000, { closeEveryTick: true }));
    expect(r).toMatchObject({ action: "settled", settled: 1 });
    expect((await readMeta(kv, 2))!.closesAt).toBe(T0 + 15 * 60_000 + 60_000);
  });

  test("playtest-only guard", () => {
    expect(isPlaytestSub("semalam_market_dev")).toBe(true);
    expect(isPlaytestSub("Semalam_Market_Dev")).toBe(true);
    expect(isPlaytestSub("SemalamNightMarket")).toBe(false);
    expect(isPlaytestSub("other_dev")).toBe(false); // a _dev suffix alone is not enough
    expect(isPlaytestSub(undefined)).toBe(false);
  });
});

describe("round-1 QA: crash, race and window paths", () => {
  const close1 = Date.UTC(2026, 10, 28, 8);

  test("a crash between the seed and the meta write is repaired; the retry reuses the stored seed", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    kv.fault = { op: "hSet", key: /^night:2:meta$/, times: 1 };
    await expect(tick(kv, rd, o(close1 + 1000))).rejects.toThrow(/injected/);
    const seed = await kv.get(KEYS.seed(2));
    expect(seed).toBeDefined();
    expect(await kv.get(KEYS.current)).toBe("1");
    const r = await tick(kv, rd, o(close1 + 16 * 60_000));
    expect(r.action).toBe("settled");
    expect(await kv.get(KEYS.seed(2))).toBe(seed);
    expect((await readMeta(kv, 2))!.postId).toBeDefined();
  });

  test("night:current pointing at a night with no meta is repaired, not stuck", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    await kv.set(KEYS.current, "2"); // as if an old build advanced without opening night 2
    const r = await tick(kv, rd, o(T0 + 60_000));
    expect(r.notes.join()).toMatch(/repair: opened missing night 2/);
    expect((await readMeta(kv, 2))?.status).toBe("open");
    expect(rd.posts.filter((p) => p.title.startsWith("Night 2 ·"))).toHaveLength(1);
  });

  test("settle never advances without the next night's post", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    await kv.set(KEYS.postLock(2), "held-by-a-stuck-caller"); // ensurePost(2) cannot create
    await expect(tick(kv, rd, o(close1 + 1000))).rejects.toThrow(/no post yet/);
    expect(await kv.get(KEYS.current)).toBe("1");
    expect((await readMeta(kv, 1))?.status).toBe("counted");
  });

  test("stats: a crash mid-loop is finished by the retry, nobody counted twice", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    for (const u of ["ana", "bob", "cat"]) await seal(kv, `t2_${u}`, u, presetPolicy("haggler"), o(T0 + 1000));
    // the THIRD stats write throws: two players are already counted when the tick dies
    kv.fault = { op: "hSet", key: /^user:t2_.*:stats$/, times: 1, skip: 2 };
    await expect(tick(kv, rd, o(close1 + 1000))).rejects.toThrow(/injected/);
    const counted = ["ana", "bob", "cat"].filter((u) => kv.h.get(KEYS.stats(`t2_${u}`))?.get("nights") === "1");
    expect(counted).toHaveLength(2);
    // a seal begun before the close lands in seals(1) only now (after the crash); the frozen field must ignore it
    const late = await seal(kv, "t2_dan", "dan", presetPolicy("pickpocket"), { ...o(close1 - 1), clock: () => close1 + 1500 });
    expect(late.night).toBe(2);
    await tick(kv, rd, o(close1 + 16 * 60_000));
    for (const u of ["ana", "bob", "cat"]) expect((await kv.hGetAll(KEYS.stats(`t2_${u}`))).nights).toBe("1");
    expect((await readField(kv, 1)).some((s) => s.userId === "t2_dan")).toBe(false);
    expect(await kv.hGet(KEYS.seals(2), "t2_dan")).toBeDefined();
    expect((await readResult(kv, 1))!.redditors).toBe(3);
    expect(kv.z.get(KEYS.lb(1))?.size).toBe(3);
  });

  test("a seal written while the settle reads seals(N) is not lost: it is also sealed for N+1", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    let ack: Awaited<ReturnType<typeof seal>> | undefined;
    // the seal starts 1 ms before the close; its write lands after the settle has read seals(1)
    kv.afterHGetAll = {
      key: KEYS.seals(1),
      fn: async () => { ack = await seal(kv, "t2_late", "late", presetPolicy("haggler"), { ...o(close1 - 1), clock: () => close1 + 1500 }); },
    };
    await tick(kv, rd, o(close1 + 1000));
    expect(ack).toMatchObject({ night: 2, counting: true });
    expect(await kv.hGet(KEYS.seals(2), "t2_late")).toBeDefined();
    await tick(kv, rd, o(close1 + DAY_MS + 1000));
    expect((await readField(kv, 2)).some((s) => s.userId === "t2_late")).toBe(true);
  });

  test("closing during the counting window keeps the stall in the already-closed night", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    await seal(kv, "t2_ana", "ana", presetPolicy("haggler"), o(T0 + 1000));
    await closeStall(kv, "t2_ana", o(close1 + 500)); // after the close, before the tick
    await tick(kv, rd, o(close1 + 1000));
    expect((await readField(kv, 1)).some((s) => s.userId === "t2_ana")).toBe(true);
    await tick(kv, rd, o(close1 + DAY_MS + 1000));
    expect((await readField(kv, 2)).some((s) => s.userId === "t2_ana")).toBe(false);
  });

  test("racing first ticks (install + cron + upgrade) make exactly one Night 1 post", async () => {
    const { kv, rd, o } = mk();
    await Promise.all([tick(kv, rd, o(T0)), tick(kv, rd, o(T0)), tick(kv, rd, o(T0 + 5))]);
    await tick(kv, rd, o(T0 + 60_000));
    expect(rd.posts.filter((p) => p.title.startsWith("Night 1 ·"))).toHaveLength(1);
    expect((await readMeta(kv, 0))?.status).toBe("settled");
  });

  test("racing settle ticks (08:00 close cron + */15 catch-up) settle once and post once", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    await seal(kv, "t2_ana", "ana", presetPolicy("haggler"), o(T0 + 1000));
    const rs = await Promise.all([tick(kv, rd, o(close1)), tick(kv, rd, o(close1))]);
    expect(rs.filter((r) => r.action === "settled")).toHaveLength(1);
    await tick(kv, rd, o(close1 + 15 * 60_000));
    expect(rd.posts.filter((p) => p.title.startsWith("Night 2 ·"))).toHaveLength(1);
    expect(rd.comments).toHaveLength(1);
    expect((await kv.hGetAll(KEYS.stats("t2_ana"))).nights).toBe("1");
  });

  test("a backlog of overdue nights settles one per tick, each with its own post", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    const late = close1 + 3 * DAY_MS + 1000; // the scheduler was down for three closes
    for (let i = 0; i < 4; i++) await tick(kv, rd, o(late + i * 60_000));
    expect(await kv.get(KEYS.current)).toBe("5");
    for (let n = 1; n <= 5; n++) expect(rd.posts.filter((p) => p.title.startsWith(`Night ${n} ·`))).toHaveLength(1);
  });

  test("the public night record carries no Reddit user ids or seal times, and still re-runs to the hash", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    await seal(kv, "t2_ana", "ana", presetPolicy("haggler"), o(T0 + 1000));
    await tick(kv, rd, o(close1 + 1000));
    const rec = await nightRecord(kv, 1);
    if (rec.status !== 200) throw new Error("expected 200");
    expect(JSON.stringify(rec.body.field)).not.toMatch(/t2_ana|sealedAt/);
    expect(verifyNight(1, rec.body.seed as Hex, rec.body.field as never, rec.body.result!.resultHash, rec.body.meta.tableId)).toBe(true);
  });

  test("an invalid stored policy is dropped at settle, never holding the night", async () => {
    const { kv, rd, o, logs } = mk();
    await tick(kv, rd, o(T0));
    await kv.hSet(KEYS.seals(1), { t2_bad: JSON.stringify({ policy: { v: 9 }, username: "bad", sealedAt: T0 }) });
    const r = await tick(kv, rd, o(close1 + 1000));
    expect(r.action).toBe("settled");
    expect(logs.some((l) => l.includes("dropped an invalid stored policy for t2_bad"))).toBe(true);
  });

  test("board comment posted but its id not stored: never posted twice", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    kv.fault = { op: "set", key: /^board:1$/, times: 1, skip: 1 }; // the claim succeeds, storing the id fails
    await tick(kv, rd, o(close1 + 1000));
    await tick(kv, rd, o(close1 + 16 * 60_000));
    await tick(kv, rd, o(close1 + 31 * 60_000));
    expect(rd.comments).toHaveLength(1);
  });

  test("a lock is released only by its owner", async () => {
    const { kv } = mk();
    const { claim, release } = await import("../market.ts");
    const mine = await claim(kv, "lock:x", 600);
    expect(mine).not.toBeNull();
    expect(await claim(kv, "lock:x", 600)).toBeNull();
    await kv.set("lock:x", "next-holder"); // my TTL ran out and someone else took it
    await release(kv, "lock:x", mine);
    expect(await kv.get("lock:x")).toBe("next-holder");
  });

  test("settle-now (force) settles an open night before its close, and only once", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    const r = await tick(kv, rd, o(T0 + 1000, { force: true }));
    expect(r).toMatchObject({ action: "settled", settled: 1 });
    expect((await readMeta(kv, 1))?.status).toBe("settled");
  });

  test("a mirrored seal keeps the streak day of the night it started in", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    kv.afterHGetAll = { key: KEYS.seals(1), fn: async () => { await seal(kv, "t2_late", "late", presetPolicy("haggler"), { ...o(close1 - 1), clock: () => close1 + 1500 }); } };
    await tick(kv, rd, o(close1 + 1000));
    const d1 = streakSlot(close1), d2 = streakSlot(close1 + DAY_MS);
    expect(await kv.bitfield(`streak:t2_late:${d1.year}`, "get", "u1", d1.day, "get", "u1", d2.day)).toEqual([1, 1]);
  });
});

describe("P1a open lows: backlog seal target, field cap, clock-skew re-check", () => {
  const close1 = Date.UTC(2026, 10, 28, 8);

  test("during a scheduler backlog a seal skips every night whose close already passed (R9)", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    const now = close1 + DAY_MS + 1000; // two days of missed ticks: Night 1 and Night 2 are both past their close
    const before = await seal(kv, "t2_ana", "ana", presetPolicy("haggler"), o(now));
    expect(before).toMatchObject({ night: 3, counting: true });
    await tick(kv, rd, o(now + 1000)); // settles 1, opens 2 (already overdue)
    expect((await readMeta(kv, 2))!.closesAt).toBeLessThan(now);
    const after = await seal(kv, "t2_bob", "bob", presetPolicy("pickpocket"), o(now + 2000));
    expect(after.night).toBe(3);
    expect(await kv.hGet(KEYS.seals(2), "t2_ana")).toBeUndefined();
    expect(await kv.hGet(KEYS.seals(2), "t2_bob")).toBeUndefined();
    await tick(kv, rd, o(now + 16 * 60_000)); // catch-up settles 2 without them
    expect((await readField(kv, 2)).some((x) => !x.house)).toBe(false);
    await tick(kv, rd, o(close1 + 2 * DAY_MS + 1000));
    const f3 = (await readField(kv, 3)).filter((x) => !x.house).map((x) => x.userId).sort();
    expect(f3).toEqual(["t2_ana", "t2_bob"]);
  });

  test("a playtest night already opened and past its 60 s close is skipped too (settle held at N)", async () => {
    const { kv, rd, o } = mk();
    const fast = (t: number) => o(t, { closeEveryTick: true });
    await tick(kv, rd, fast(T0));
    await kv.set(KEYS.postLock(2), "held-by-a-stuck-caller"); // Night 2 opens but gets no post: the settle holds at 1
    await expect(tick(kv, rd, fast(T0 + 61_000))).rejects.toThrow(/no post yet/);
    expect(await kv.get(KEYS.current)).toBe("1");
    const m2 = (await readMeta(kv, 2))!;
    const s = await seal(kv, "t2_ana", "ana", presetPolicy("haggler"), fast(m2.closesAt + 1)); // 1 and 2 both past close
    expect(s.night).toBe(3);
    expect(await kv.hGet(KEYS.seals(2), "t2_ana")).toBeUndefined();
  });

  test(`the field is capped at ${MAX_REDDITOR_STALLS} redditor stalls, earliest sealers kept, + 30 house`, async () => {
    const { kv, rd, o, logs } = mk();
    await tick(kv, rd, o(T0));
    const total = MAX_REDDITOR_STALLS + 5;
    const entries: Record<string, string> = {};
    for (let i = 0; i < total; i++) {
      entries[`t2_u${i}`] = JSON.stringify({ policy: presetPolicy("haggler"), username: `u${i}`, sealedAt: T0 + 1000 + i });
    }
    await kv.hSet(KEYS.seals(1), entries);
    await tick(kv, rd, o(close1 + 1000));
    const f = await readField(kv, 1);
    expect(f.filter((x) => !x.house)).toHaveLength(MAX_REDDITOR_STALLS);
    expect(f.filter((x) => x.house)).toHaveLength(30);
    expect(f.some((x) => x.userId === `t2_u${total - 1}`)).toBe(false); // the last sealer is the one dropped
    expect(f.some((x) => x.userId === "t2_u0")).toBe(true);
    expect(logs.some((l) => l.includes(`capped ${total} redditor stalls`))).toBe(true);
    expect((await readResult(kv, 1))!.redditors).toBe(MAX_REDDITOR_STALLS);
  });

  test("clock skew: an open, not-overdue night whose field is already frozen mirrors the seal into N+1", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    await kv.set(KEYS.field(1), "[]"); // another instance's clock already passed the close and froze the field
    const s = await seal(kv, "t2_ana", "ana", presetPolicy("haggler"), o(T0 + 1000));
    expect(s).toMatchObject({ night: 2, counting: true });
    expect(await kv.hGet(KEYS.seals(1), "t2_ana")).toBeDefined();
    expect(await kv.hGet(KEYS.seals(2), "t2_ana")).toBeDefined();
    expect((await readMeta(kv, 1))!.status).toBe("open");
  });

  test("a backlog seal at N+2 is fully recorded: ack, stall, active score, streak of N+2's close, init sealedNext", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    const now = close1 + DAY_MS + 1000;
    const s = await seal(kv, "t2_ana", "ana", presetPolicy("haggler"), o(now));
    expect(s.night).toBe(3);
    expect(await kv.hGet(KEYS.stall("t2_ana"), "lastSealedNight")).toBe("3");
    expect(kv.z.get(KEYS.active)?.get("t2_ana")).toBe(3);
    const close3 = close1 + 2 * DAY_MS;
    const slot = streakSlot(close3);
    expect(s.streakDay).toBe(slot.day);
    expect((await kv.bitfield(KEYS.streak("t2_ana", slot.year), "get", "u1", slot.day))[0]).toBe(1);
    const init = await initState(kv, "t2_ana", o(now + 1));
    expect(init.me).toMatchObject({ sealedTonight: false, sealedNext: true, lastSealedNight: 3 });
  });

  test("backlog seal at N+2, then Close my stall: it trades in no later night", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    const now = close1 + DAY_MS + 1000;
    expect((await seal(kv, "t2_ana", "ana", presetPolicy("haggler"), o(now))).night).toBe(3);
    await closeStall(kv, "t2_ana", o(now + 1000));
    expect(await kv.hGet(KEYS.seals(3), "t2_ana")).toBeUndefined();
    await tick(kv, rd, o(now + 2000));
    await tick(kv, rd, o(now + 16 * 60_000));
    await tick(kv, rd, o(close1 + 2 * DAY_MS + 1000));
    for (const m of [1, 2, 3]) expect((await readField(kv, m)).some((x) => x.userId === "t2_ana")).toBe(false);
  });

  test("buildField drops a fresh seal whose owner closed after sealing and before the close (defence in depth)", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    await seal(kv, "t2_ana", "ana", presetPolicy("haggler"), o(T0 + 1000));
    await kv.hSet(KEYS.stall("t2_ana"), { closedAt: String(T0 + 2000) }); // closedAt written, seal row left behind
    await tick(kv, rd, o(close1 + 1000));
    expect((await readField(kv, 1)).some((x) => x.userId === "t2_ana")).toBe(false);
  });

  test("cap with fresh + carried: every fresh seal kept, then the newest carried, sealedAt ties broken by id", async () => {
    const { kv, rd, o, logs } = mk();
    await tick(kv, rd, o(T0));
    // Night 1's frozen field: 200 stalls sealed for Night 1 and 100 older ones (sealedNight 0)
    const frozen = [] as Record<string, unknown>[];
    for (let i = 0; i < 300; i++) {
      const userId = `t2_c${i}`;
      frozen.push({ id: playerId(userId), policy: presetPolicy("steady-hand"), label: `u/c${i}`, house: false, carried: i >= 200, sealedNight: i < 200 ? 1 : 0, sealedAt: i < 200 ? T0 + 1000 + i : T0 + i - 200, userId }); // older = earlier
    }
    await kv.set(KEYS.field(1), JSON.stringify(frozen));
    await tick(kv, rd, o(close1 + 1000)); // settles Night 1 on the frozen field
    // Night 2: 300 fresh seals, all at the SAME instant (tie on sealedAt), later than every carried stall's seal
    const entries: Record<string, string> = {};
    for (let i = 0; i < 300; i++) entries[`t2_f${i}`] = JSON.stringify({ policy: presetPolicy("haggler"), username: `f${i}`, sealedAt: close1 + 5000 });
    await kv.hSet(KEYS.seals(2), entries);
    await tick(kv, rd, o(close1 + DAY_MS + 1000));
    const f2 = (await readField(kv, 2)).filter((x) => !x.house);
    expect(f2).toHaveLength(MAX_REDDITOR_STALLS);
    expect(f2.filter((x) => !x.carried)).toHaveLength(300); // all fresh kept
    const carried = f2.filter((x) => x.carried);
    expect(carried).toHaveLength(MAX_REDDITOR_STALLS - 300);
    expect(carried.every((x) => x.sealedNight === 1)).toBe(true); // newer carried beat the sealedNight-0 ones
    const freshIds = f2.filter((x) => !x.carried).map((x) => x.id);
    expect(freshIds).toEqual([...freshIds].sort()); // equal sealedAt → ordered by id, deterministic
    expect(logs.some((l) => /capped 600 redditor stalls at 470; dropped 130: t2_c/.test(l))).toBe(true);
  });
});
