import { Hono } from "hono";
import type { Context as HonoContext } from "hono";
import { getRequestListener } from "@hono/node-server";
import { context, createServer, getServerPort, reddit, scheduler, settings } from "@devvit/web/server";
import { kv, redditPort } from "./devvit.ts";
import { closeStall, nightRecord, publicField, readResult, readField, seal, tick, verifyNight, KEYS, type MarketOpts, type TickReport } from "./market.ts";
import { PRESET_KEYS, presetPolicy, parsePolicy, type PresetKey } from "../shared/night.ts";
import type { Hex } from "viem";
import { isPlaytestSub } from "./guards.ts";
import { SuggestBusy, afterSeal, initView, precomputeSuggestions, suggestionFor } from "./loop.ts";

/** The Reddit port for a seal/keep. A mod can switch the streak user flair off (setting userFlairStreak): it replaces a
 *  player's flair text in the sub, so a community with its own flair keeps it. No setUserFlair → afterSeal writes none. */
async function sealPort() {
  const rp = redditPort();
  const on = await settings.get<boolean>("userFlairStreak").catch(() => false); // fail closed: an unreadable setting never overwrites flair
  return on === false ? { ...rp, setUserFlair: undefined } : rp;
}

const app = new Hono();
const log = (line: string) => console.log(line);


async function opts(): Promise<MarketOpts> {
  const fast = isPlaytestSub(context.subredditName) && (await settings.get<boolean>("playtestCloseEveryTick")) === true;
  return { now: Date.now(), clock: () => Date.now(), closeEveryTick: fast, log };
}

const toast = (c: HonoContext, text: string, appearance: "success" | "neutral" = "neutral") =>
  c.json({ showToast: { text, appearance } });

// ---------- webview API ----------
app.get("/api/init", async (c) => {
  const state = await initView(kv, context.userId, await opts());
  return c.json({ ...state, username: context.username ?? null, loggedIn: !!context.userId });
});

app.get("/api/night/:n", async (c) => {
  const r = await nightRecord(kv, Number(c.req.param("n")));
  if (r.status !== 200) return c.json({ error: r.status === 403 ? "night still open" : "no such night" }, r.status);
  return c.json(r.body);
});

app.get("/api/suggest", async (c) => {
  const preset = c.req.query("preset") ?? "";
  if (!(PRESET_KEYS as readonly string[]).includes(preset)) return c.json({ error: "unknown preset" }, 400);
  // the client names the night it shows; only a counted/settled night with a public field is served
  const nq = c.req.query("night");
  const night = nq === undefined ? undefined : /^\d+$/.test(nq) ? Number(nq) : NaN;
  if (night !== undefined && !Number.isInteger(night)) return c.json({ error: "bad night" }, 400);
  let s;
  try {
    s = await suggestionFor(kv, preset as PresetKey, await opts(), night);
  } catch (e) {
    if (e instanceof SuggestBusy) return c.json({ error: "busy" }, 503); // the webview falls back to its own search
    throw e;
  }
  if (!s) return c.json({ error: "no settled night yet" }, 404);
  return c.json(s);
});

app.post("/api/seal", async (c) => {
  const userId = context.userId;
  if (!userId) return c.json({ error: "log in to seal a stall" }, 401);
  const body = (await c.req.json().catch(() => ({}))) as { preset?: string; policy?: unknown };
  let policy;
  try {
    if (body.preset && (PRESET_KEYS as readonly string[]).includes(body.preset)) policy = presetPolicy(body.preset as PresetKey);
    else policy = parsePolicy(body.policy).policy;
  } catch (e) {
    return c.json({ error: `invalid policy: ${String((e as Error).message).slice(0, 160)}` }, 400);
  }
  // the username is a label: an unverified Reddit round trip must never be able to fail the seal
  const username = context.username ?? (await reddit.getCurrentUsername().catch(() => undefined)) ?? "redditor";
  const o = await opts();
  const r = await seal(kv, userId, username, policy, o);
  const flair = await afterSeal(kv, await sealPort(), userId, username, r.night, o);
  return c.json({ ok: true, ...r, streak: flair.streak, userFlair: flair.userFlair ?? null });
});

app.post("/api/keep", async (c) => {
  const userId = context.userId;
  if (!userId) return c.json({ error: "log in first" }, 401);
  const stall = await kv.hGetAll(KEYS.stall(userId));
  if (!stall.policy) return c.json({ error: "no stall to keep" }, 404);
  const o = await opts();
  const username = stall.username ?? context.username ?? "redditor";
  let policy;
  try {
    policy = parsePolicy(JSON.parse(stall.policy)).policy; // stored by /api/seal, re-checked anyway
  } catch {
    return c.json({ error: "your saved stall could not be read — pick a ticket and seal again" }, 400);
  }
  const r = await seal(kv, userId, username, policy, o);
  const flair = await afterSeal(kv, await sealPort(), userId, username, r.night, o);
  return c.json({ ok: true, ...r, streak: flair.streak, userFlair: flair.userFlair ?? null });
});

app.post("/api/close", async (c) => {
  const userId = context.userId;
  if (!userId) return c.json({ error: "log in first" }, 401);
  await closeStall(kv, userId, await opts());
  return c.json({ ok: true });
});

// ---------- scheduler ----------
async function runTick(source: string, extra: Partial<MarketOpts> = {}): Promise<TickReport | { action: "error"; night: number; error: string }> {
  const o = { ...(await opts()), ...extra };
  try {
    const r = await tick(kv, redditPort(), o);
    log(`TICK ${source} ${JSON.stringify({ ...r, at: new Date(o.now).toISOString(), fast: !!o.closeEveryTick })}`);
    // last, non-fatal: the four presets' suggested chips for the night that just settled (/api/suggest fills misses)
    if (r.action === "settled" && r.settled !== undefined) await precomputeSuggestions(kv, r.settled, o).catch(() => undefined);
    return r;
  } catch (e) {
    const error = String((e as Error)?.message ?? e).slice(0, 300);
    log(`TICK ${source} error ${JSON.stringify({ error, at: new Date(o.now).toISOString() })}`);
    // Redis may be why the tick failed: the diagnostic toast must not depend on it
    const night = Number((await kv.get(KEYS.current).catch(() => null)) ?? 0);
    return { action: "error", night, error };
  }
}

app.post("/internal/scheduler/settle", async (c) => {
  await runTick("cron");
  return c.json({ status: "ok" });
});

// ---------- triggers ----------
app.post("/internal/triggers/install", async (c) => {
  await runTick("install");
  return c.json({ status: "ok" });
});
app.post("/internal/triggers/upgrade", async (c) => {
  await runTick("upgrade");
  return c.json({ status: "ok" });
});

// ---------- moderator menu ----------
app.post("/internal/menu/open-now", async (c) => {
  const r = await runTick("menu");
  if (r.action === "error") return toast(c, `holding at Night ${r.night}: ${r.error.slice(0, 80)}`);
  return toast(c, r.action === "settled" ? `Night ${r.settled} settled · Night ${r.opened} is open` : `Night ${r.night} is open`, "success");
});

app.post("/internal/menu/settle-now", async (c) => {
  if (!isPlaytestSub(context.subredditName) || (await settings.get<boolean>("allowManualSettle")) !== true)
    return toast(c, "settle-now runs only in a playtest sub with allowManualSettle on");
  const r = await runTick("settle-now", { force: true });
  return toast(c, `settle-now: ${r.action} (night ${r.night})`, r.action === "error" ? "neutral" : "success");
});

app.post("/internal/menu/export-night", async (c) => {
  const n = Number((await kv.get(KEYS.current)) ?? 0) - 1;
  if (n < 0) return toast(c, "no settled night yet");
  const [res, field, seed] = await Promise.all([readResult(kv, n), readField(kv, n), kv.get(KEYS.seed(n))]);
  if (!res || !seed) return toast(c, `night ${n} has no result`);
  const ok = verifyNight(n, seed as Hex, field, res.resultHash, res.tableId);
  log(`EVIDENCE-EXPORT night-${n} ${JSON.stringify({ redditors: res.redditors, house: res.house, resultHash: res.resultHash, recomputed: ok })}`);
  const blob = Buffer.from(JSON.stringify({ night: n, seed, tableId: res.tableId, field: publicField(field), resultHash: res.resultHash })).toString("base64");
  const parts = Math.ceil(blob.length / 4000);
  for (let i = 0; i < parts; i++) log(`EVIDENCE-FIELD night-${n} ${i + 1}/${parts} ${blob.slice(i * 4000, (i + 1) * 4000)}`);
  return toast(c, `night ${n} exported (${parts} chunks, recompute ${ok ? "matches" : "MISMATCH"})`, "success");
});

app.post("/internal/menu/seed-test-stalls", async (c) => {
  if (!isPlaytestSub(context.subredditName) || (await settings.get<boolean>("allowManualSettle")) !== true)
    return toast(c, "TEST stalls are playtest-sub only");
  const o = await opts();
  for (const [i, p] of (["pickpocket", "haggler", "tit-for-tat"] as const).entries())
    await seal(kv, `t2_test${i + 1}`, `TEST · ${p}`, presetPolicy(p), o);
  return toast(c, "3 TEST stalls sealed", "success");
});

// P1a spike: the platform calls the spec marks "unverified until P1a". Each result → one PROBE log line.
app.post("/internal/menu/probe", async (c) => {
  if (!isPlaytestSub(context.subredditName)) return toast(c, "probes run only in the playtest sub");
  const out: Record<string, unknown> = { sub: context.subredditName, appVersion: context.appVersion };
  const t = async (k: string, f: () => Promise<unknown>) => {
    try {
      out[k] = (await f()) ?? "ok";
    } catch (e) {
      out[k] = `ERR ${String((e as Error)?.message ?? e).slice(0, 200)}`;
    }
  };
  const n = Number((await kv.get(KEYS.current)) ?? 0);
  const meta = n ? await kv.hGetAll(KEYS.meta(n)) : {};
  await t("redisRoundTrip", async () => {
    await kv.set("probe:rt", "x");
    return (await kv.get("probe:rt")) === "x";
  });
  await t("bitfield", async () => {
    await kv.bitfield("probe:bits", "set", "u1", 5, 1);
    return (await kv.bitfield("probe:bits", "get", "u1", 5))[0];
  });
  await t("postData", async () => (meta.postId ? (await reddit.getPostById(meta.postId as `t3_${string}`)).id : "no post"));
  await t("findPost", async () => redditPort().findPost(`Night ${n} ·`));
  await t("setUserFlair", async () => {
    const me = context.username ?? (await reddit.getCurrentUsername());
    await reddit.setUserFlair({ subredditName: context.subredditName, username: me!, text: "NIGHT MARKET · probe" });
  });
  await t("runtimeJob", async () =>
    scheduler.runJob({ name: "settle-runtime", runAt: new Date(Date.now() + 60_000), data: { source: "probe" } }),
  );
  log(`PROBE ${JSON.stringify(out)}`);
  return toast(c, "probes logged (devvit logs)", "success");
});

app.post("/internal/scheduler/settle-runtime", async (c) => {
  await runTick("runtime-job");
  return c.json({ status: "ok" });
});

const listener = getRequestListener(app.fetch);
createServer(listener).listen(getServerPort());
