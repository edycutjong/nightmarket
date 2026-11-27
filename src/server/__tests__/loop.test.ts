import { describe, expect, test } from "vitest";
import { FakeKV, FakeReddit, seq } from "./fakes.ts";
import { KEYS, readField, readMeta, seal, tick, nightRecord, closeStall, type MarketOpts } from "../market.ts";
import { POST_FLAIR_THROTTLE_MS, SUGGEST_KEY, SuggestBusy, afterSeal, carryCount, initView, precomputeSuggestions, suggestionFor, streakOf, userFlairText, latestSettled } from "../loop.ts";
import { DAY_MS, PRESET_KEYS, playerId, presetPolicy } from "../../shared/night.ts";
import { practiceField, storyOf, traceNight, robberLine } from "../../shared/story.ts";
import { rankIn } from "../../shared/whatif.ts";
import type { Hex } from "viem";

const T0 = Date.UTC(2026, 10, 27, 12, 0); // Night 1 closes Sat 28 Nov 08:00 UTC
const CLOSE1 = Date.UTC(2026, 10, 28, 8);
const mk = () => {
  const kv = new FakeKV();
  const rd = new FakeReddit();
  const randomSeed = seq();
  const logs: string[] = [];
  const o = (now: number, extra: Partial<MarketOpts> = {}): MarketOpts => ({ now, randomSeed, log: (l) => logs.push(l), ...extra });
  return { kv, rd, o, logs };
};
const NAMES = ["ana", "bob", "cici", "dewi", "eko"];
const PICKS = ["pickpocket", "haggler", "tit-for-tat", "steady-hand", "pickpocket"] as const;

/** bootstrap, five redditors seal for Night 1, Night 1 settles → Night 2 open */
async function oneNight() {
  const t = mk();
  await tick(t.kv, t.rd, t.o(T0));
  for (const [i, n] of NAMES.entries()) await seal(t.kv, `t2_${n}`, n, presetPolicy(PICKS[i]), t.o(T0 + 1000 * (i + 1)));
  const r = await tick(t.kv, t.rd, t.o(CLOSE1 + 1000));
  expect(r.action).toBe("settled");
  return t;
}

describe("a2a r04: a committed seal is never reported as failed", () => {
  test("afterSeal resolves when its first Redis read fails (the seal is already in the market)", async () => {
    const { kv, rd, o } = mk();
    await tick(kv, rd, o(T0));
    const r = await seal(kv, "t2_ana", "ana", presetPolicy("haggler"), o(T0 + 1000));
    kv.fault = { op: "get", key: /^night:current$/, times: 1 };
    const out = await afterSeal(kv, rd, "t2_ana", "ana", r.night, o(T0 + 2000));
    expect(out.notes).toBeDefined();
    expect(await kv.hGet(KEYS.seals(1), "t2_ana")).toBeDefined();
  });

  test("seal bookkeeping that fails after the commit point still acks the seal and logs it", async () => {
    const { kv, rd, o, logs } = mk();
    await tick(kv, rd, o(T0));
    kv.fault = { op: "hSet", key: /^stall:t2_ana$/, times: 1 };
    const r = await seal(kv, "t2_ana", "ana", presetPolicy("haggler"), o(T0 + 1000));
    expect(r.night).toBe(1);
    expect(await kv.hGet(KEYS.seals(1), "t2_ana")).toBeDefined(); // in tonight's field
    expect(logs.some((l) => l.startsWith("SEAL bookkeeping incomplete for night 1"))).toBe(true);
  });
});

describe("suggestions for the shared practice stall (M5)", () => {
  test("the settle precomputes all four; /api/suggest serves the cached key; the chip reproduces its rank", async () => {
    const { kv, o } = await oneNight();
    const notes = await precomputeSuggestions(kv, 1, o(CLOSE1 + 2000));
    expect(notes).toHaveLength(4);
    for (const k of PRESET_KEYS) expect(await kv.get(SUGGEST_KEY(1, k))).toBeTruthy();
    const seed = (await kv.get(KEYS.seed(1))) as Hex;
    const field = await readField(kv, 1);
    const tid = (await readMeta(kv, 1))!.tableId;
    for (const k of PRESET_KEYS) {
      const s = (await suggestionFor(kv, k, o(CLOSE1 + 3000)))!;
      expect(s.night).toBe(1);
      expect(s.preset).toBe(k);
      const base = practiceField(field, 1, presetPolicy(k), null);
      expect(rankIn(1, seed, base.field, base.id, tid).rank).toBe(s.from);
      if (s.kind !== "hold") {
        const pf = practiceField(field, 1, s.policy, null);
        expect(rankIn(1, seed, pf.field, pf.id, tid).rank).toBe(s.to);
        expect(s.to).toBeLessThan(s.from);
      }
    }
  });

  test("a missing key is computed once and stored; a second call is a cache read", async () => {
    const { kv, o } = await oneNight();
    expect(await latestSettled(kv)).toBe(1);
    const a = await suggestionFor(kv, "haggler", o(CLOSE1 + 2000));
    const stored = await kv.get(SUGGEST_KEY(1, "haggler"));
    expect(JSON.parse(stored!)).toEqual(a);
    await kv.set(SUGGEST_KEY(1, "haggler"), JSON.stringify({ ...a, ms: -1 }));
    expect((await suggestionFor(kv, "haggler", o(CLOSE1 + 3000)))!.ms).toBe(-1);
  });

  test("a cold chip being computed by another request answers busy (the webview searches itself), then serves the cache", async () => {
    const { kv, o } = await oneNight();
    await kv.set("lock:suggest:1:haggler", "someone-else", { nx: true });
    await expect(suggestionFor(kv, "haggler", o(CLOSE1 + 2000), 1)).rejects.toBeInstanceOf(SuggestBusy);
    await kv.del("lock:suggest:1:haggler");
    const a = (await suggestionFor(kv, "haggler", o(CLOSE1 + 3000), 1))!;
    expect(a.night).toBe(1);
    expect(await kv.get("lock:suggest:1:haggler")).toBeUndefined(); // released by its owner
  });

  test("the settle's precompute survives a chip another request is computing (SuggestBusy is one note, not a throw)", async () => {
    const { kv, o } = await oneNight();
    await kv.set("lock:suggest:1:haggler", "someone-else", { nx: true });
    const notes = await precomputeSuggestions(kv, 1, o(CLOSE1 + 2000));
    expect(notes.filter((x) => x.startsWith("suggest haggler failed"))).toHaveLength(1);
    expect(notes).toHaveLength(4);
  });

  test("carryCount applies buildField's test: a close tapped after tonight's close still carries tonight", async () => {
    const { kv, o } = await oneNight();
    const field = await readField(kv, 1);
    const close2 = (await readMeta(kv, 2))!.closesAt;
    expect(await carryCount(kv, 2, field, close2)).toBe(5);
    await closeStall(kv, "t2_ana", o(close2 + 60_000)); // during the count: affects Night 3 onward
    expect(await carryCount(kv, 2, field, close2)).toBe(5);
    await closeStall(kv, "t2_bob", o(close2 - 60_000)); // before the close: leaves tonight
    expect(await carryCount(kv, 2, field, close2)).toBe(4);
  });

  test("a named night is served only once its field is public (never the open night)", async () => {
    const { kv, o } = await oneNight();
    expect((await suggestionFor(kv, "pickpocket", o(CLOSE1 + 2000), 1))!.night).toBe(1);
    expect(await suggestionFor(kv, "pickpocket", o(CLOSE1 + 2000), 2)).toBeNull(); // night 2 is open
  });

  test("before any night has a public field there is no suggestion", async () => {
    const t = mk();
    expect(await suggestionFor(t.kv, "haggler", t.o(T0))).toBeNull();
  });
});

describe("breakfast from the stored night (M3 values, agent-test)", () => {
  test("the public night re-runs to the stored hash and names a redditor robber first", async () => {
    const { kv } = await oneNight();
    const rec = await nightRecord(kv, 1);
    expect(rec.status).toBe(200);
    const body = (rec as unknown as { body: { seed: Hex; field: never[]; result: { resultHash: Hex; ranking: { id: Hex; rank: number }[] } } }).body;
    const res = traceNight(1, body.seed, body.field, (rec as unknown as { body: { meta: { tableId: string } } }).body.meta.tableId);
    expect(res.resultHash).toBe(body.result.resultHash);
    for (const n of NAMES) {
      const st = storyOf(res, body.field, playerId(`t2_${n}`));
      expect(st.rank).toBe(body.result.ranking.find((r) => r.id.toLowerCase() === playerId(`t2_${n}`).toLowerCase())!.rank);
      if (st.robbedBy.some((e) => !e.house)) expect(st.topRobber!.house).toBe(false);
      expect(robberLine(st).length).toBeGreaterThan(10);
    }
  });
});

describe("streak (M11)", () => {
  test("consecutive close days count; a missed night resets", async () => {
    const kv = new FakeKV();
    const day = (ms: number) => {
      const d = new Date(ms);
      return { year: d.getUTCFullYear(), day: Math.floor((ms - Date.UTC(d.getUTCFullYear(), 0, 1)) / DAY_MS) };
    };
    for (const k of [0, 1, 2]) {
      const { year, day: d } = day(CLOSE1 + k * DAY_MS);
      await kv.bitfield(KEYS.streak("u", year), "set", "u1", d, 1);
    }
    expect(await streakOf(kv, "u", CLOSE1 + 2 * DAY_MS)).toBe(3);
    expect(await streakOf(kv, "u", CLOSE1 + 3 * DAY_MS)).toBe(0); // night 4 missed
    expect(await streakOf(kv, "u", CLOSE1 + DAY_MS)).toBe(2);
  });

  test("the streak crosses New Year (bits live in per-year keys)", async () => {
    const kv = new FakeKV();
    const dec31 = Date.UTC(2026, 11, 31, 8), jan1 = Date.UTC(2027, 0, 1, 8);
    await kv.bitfield(KEYS.streak("u", 2026), "set", "u1", 364, 1);
    await kv.bitfield(KEYS.streak("u", 2027), "set", "u1", 0, 1);
    expect(await streakOf(kv, "u", jan1)).toBe(2);
    expect(await streakOf(kv, "u", dec31)).toBe(1);
  });

  test("a seal shows streak 1 on the card; sealing every night grows it; a gap resets", async () => {
    const { kv, rd, o } = await oneNight(); // ana sealed Night 1, Night 2 open
    let v = await initView(kv, "t2_ana", o(CLOSE1 + 5000));
    expect(v.me!.streak).toBe(1); // through last night
    await seal(kv, "t2_ana", "ana", presetPolicy("haggler"), o(CLOSE1 + 6000));
    v = await initView(kv, "t2_ana", o(CLOSE1 + 7000));
    expect(v.me!.sealedTonight).toBe(true);
    expect(v.me!.streak).toBe(2);
    // Night 2 settles; ana skips Night 3 → on Night 4 her card shows 0 (the lamp may still be on: carry-over)
    await tick(kv, rd, o(CLOSE1 + DAY_MS + 1000));
    await tick(kv, rd, o(CLOSE1 + 2 * DAY_MS + 1000));
    v = await initView(kv, "t2_ana", o(CLOSE1 + 2 * DAY_MS + 5000));
    expect(v.night).toBe(4);
    expect(v.me!.streak).toBe(0);
    expect(v.me!.lampLeftOn).toBe(3); // sealed for Night 2, still trading on Night 4 = its 3rd night
  });
});

describe("flair after a seal (M12 post line, M16 user flair)", () => {
  test("post flair NIGHT n · k SEALED at most once per 60 s; user flair = streak + last rank", async () => {
    const { kv, rd, o } = await oneNight();
    const r = await seal(kv, "t2_ana", "ana", presetPolicy("haggler"), o(CLOSE1 + 10_000));
    const a = await afterSeal(kv, rd, "t2_ana", "ana", r.night, o(CLOSE1 + 10_000));
    const post2 = rd.posts.find((p) => p.title.startsWith("Night 2 ·"))!;
    expect(a.postFlair).toBe("NIGHT 2 · 1 SEALED");
    expect(post2.flair).toBe("NIGHT 2 · 1 SEALED");
    const rank = Number(await kv.hGet(KEYS.stats("t2_ana"), "lastRank"));
    expect(rd.userFlair.get("ana")).toBe(userFlairText(2, rank));
    expect(userFlairText(2, rank)).toMatch(/^🏮 2 nights · #\d+$/);
    await seal(kv, "t2_bob", "bob", presetPolicy("pickpocket"), o(CLOSE1 + 20_000));
    const b = await afterSeal(kv, rd, "t2_bob", "bob", 2, o(CLOSE1 + 20_000));
    expect(b.postFlair).toBeUndefined(); // throttled (< 60 s)
    const c = await afterSeal(kv, rd, "t2_bob", "bob", 2, o(CLOSE1 + 10_000 + POST_FLAIR_THROTTLE_MS));
    expect(c.postFlair).toBe("NIGHT 2 · 2 SEALED");
  });

  test("a failing flair never fails the seal", async () => {
    const { kv, rd, o, logs } = await oneNight();
    rd.failFlair = 5;
    rd.failUserFlair = 5;
    const r = await seal(kv, "t2_cici", "cici", presetPolicy("haggler"), o(CLOSE1 + 10_000));
    const a = await afterSeal(kv, rd, "t2_cici", "cici", r.night, o(CLOSE1 + 10_000));
    expect(a.notes).toHaveLength(2);
    expect(logs.some((l) => l.startsWith("AFTERSEAL"))).toBe(true);
    expect(await kv.hGet(KEYS.seals(2), "t2_cici")).toBeTruthy();
  });

  test("a mod's flair opt-out (port without setUserFlair) keeps the player's own flair; streak + post line still work", async () => {
    const { kv, rd, o } = await oneNight();
    rd.userFlair.set("dewi", "Bakso enjoyer"); // the flair the player chose in this sub
    const noFlair = new Proxy(rd, { get: (t, k) => (k === "setUserFlair" ? undefined : Reflect.get(t, k)) });
    const r = await seal(kv, "t2_dewi", "dewi", presetPolicy("haggler"), o(CLOSE1 + 10_000));
    const a = await afterSeal(kv, noFlair, "t2_dewi", "dewi", r.night, o(CLOSE1 + 10_000));
    expect(a.userFlair).toBeUndefined();
    expect(rd.userFlair.get("dewi")).toBe("Bakso enjoyer");
    expect(a.streak).toBeGreaterThan(0);
    expect(a.postFlair).toBe("NIGHT 2 · 1 SEALED");
    expect(a.notes).toHaveLength(0);
  });

  test("userFlairText reads like the card", () => {
    expect(userFlairText(1, null)).toBe("🏮 1 night");
    expect(userFlairText(7, 3)).toBe("🏮 7 nights · #3");
  });
});

describe("/api/init view (S0 card values, live)", () => {
  test("logged out: last night's street with three named awnings, lantern holder first, one lamp per stall", async () => {
    const { kv, o } = await oneNight();
    const v = await initView(kv, undefined, o(CLOSE1 + 5000));
    expect(v.night).toBe(2);
    expect(v.me).toBeNull();
    expect(v.street!.size).toBe(35);
    expect(v.street!.lamps).toHaveLength(35);
    expect(v.street!.awnings).toHaveLength(3);
    expect(v.street!.awnings[0].label).toBe(v.last!.lantern!.label);
    expect(v.street!.awnings[0].house).toBe(false);
    for (const l of v.street!.lamps) expect(l.b).toBeGreaterThanOrEqual(1);
  });

  test("carry count = last night's redditor stalls that trade again tonight (closed ones and re-seals counted right)", async () => {
    const { kv, o } = await oneNight(); // 5 redditors in Night 1
    let v = await initView(kv, undefined, o(CLOSE1 + 5000));
    expect(v.street!.redditors).toBe(5);
    expect(v.street!.carry).toBe(5);
    await closeStall(kv, "t2_bob", o(CLOSE1 + 6000));
    await seal(kv, "t2_ana", "ana", presetPolicy("haggler"), o(CLOSE1 + 7000));
    v = await initView(kv, undefined, o(CLOSE1 + 8000));
    expect(v.street!.carry).toBe(4);
  });

  test("my sim id, keepable, and a closed stall reads closed (not lamp left on)", async () => {
    const { kv, o } = await oneNight();
    let v = await initView(kv, "t2_bob", o(CLOSE1 + 5000));
    expect(v.me!.id).toBe(playerId("t2_bob"));
    expect(v.me!.keepable).toBe(true);
    expect(v.me!.closed).toBe(false);
    await closeStall(kv, "t2_bob", o(CLOSE1 + 6000));
    v = await initView(kv, "t2_bob", o(CLOSE1 + 7000));
    expect(v.me!.closed).toBe(true);
    expect(v.me!.lampLeftOn).toBeNull();
    await seal(kv, "t2_bob", "bob", presetPolicy("haggler"), o(CLOSE1 + 8000));
    v = await initView(kv, "t2_bob", o(CLOSE1 + 9000));
    expect(v.me!.closed).toBe(false);
    expect(v.me!.sealedTonight).toBe(true);
  });

  test("hidden until close: init exposes no other player's policy while the night is open", async () => {
    const { kv, o } = await oneNight();
    await seal(kv, "t2_dewi", "dewi", presetPolicy("tit-for-tat"), o(CLOSE1 + 5000));
    const v = JSON.stringify(await initView(kv, "t2_eko", o(CLOSE1 + 6000)));
    expect(v).not.toContain("t2_dewi");
    expect((await nightRecord(kv, 2)).status).toBe(403);
  });
});
