// Permission boundary, tested at the HTTP route layer (src/server/index.ts) rather than on the guard helper alone:
// the Devvit runtime is replaced by in-memory stand-ins, the real Hono app is captured from its request listener,
// and every refused call must leave Redis without a trace of the write it tried to make.
import { beforeEach, describe, expect, test, vi } from "vitest";
import { FakeKV } from "./fakes.ts";

const rt = vi.hoisted(() => ({
  kv: undefined as unknown as InstanceType<typeof import("./fakes.ts").FakeKV>,
  ctx: { subredditName: undefined as string | undefined, userId: undefined as string | undefined, username: undefined as string | undefined },
  settings: {} as Record<string, unknown>,
  fetch: undefined as unknown as (req: Request) => Promise<Response>,
}));

vi.mock("@hono/node-server", () => ({
  getRequestListener: (fetch: (req: Request) => Promise<Response>) => {
    rt.fetch = fetch;
    return () => {};
  },
}));

vi.mock("@devvit/web/server", () => ({
  context: new Proxy({}, { get: (_t, k: string) => (rt.ctx as Record<string, unknown>)[k] }),
  redis: new Proxy({}, { get: (_t, k: string) => { const v = (rt.kv as unknown as Record<string, unknown>)[k]; return typeof v === "function" ? v.bind(rt.kv) : v; } }),
  settings: { get: async (k: string) => rt.settings[k] },
  reddit: {
    getCurrentUsername: async () => rt.ctx.username,
    submitCustomPost: async () => ({ id: "t3_fake" }),
    getNewPosts: () => ({ all: async () => [] }),
    setPostFlair: async () => {},
    setUserFlair: async () => {},
    submitComment: async () => ({ id: "t1_fake" }),
  },
  scheduler: { runJob: async () => "job" },
  createServer: () => ({ listen: () => {} }),
  getServerPort: () => 0,
}));

await import("../index.ts");

const call = async (path: string, body: unknown = {}) => {
  const res = await rt.fetch(new Request(`http://app${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
  const text = await res.text();
  if (res.status >= 500) throw new Error(`${path} → ${res.status}: ${text}`);
  return { status: res.status, json: JSON.parse(text) as Record<string, unknown> };
};
/** every key and value in the fake Redis, as one string: a refused write must not appear anywhere in it */
const dump = (kv: FakeKV) =>
  JSON.stringify([[...kv.s], [...kv.h].map(([k, m]) => [k, [...m]]), [...kv.z].map(([k, m]) => [k, [...m]])]);

beforeEach(() => {
  rt.kv = new FakeKV();
  rt.ctx.subredditName = "SemalamNightMarket";
  rt.ctx.userId = undefined;
  rt.ctx.username = undefined;
  rt.settings = { userFlairStreak: true };
});

describe("permission boundary at the route layer", () => {
  test("a logged-out viewer cannot seal: 401 and no stall is written", async () => {
    const r = await call("/api/seal", { preset: "pickpocket" });
    expect(r.status).toBe(401);
    expect(dump(rt.kv)).not.toMatch(/pickpocket|t2_/);
  });

  test("a public sub refuses TEST stalls even when a mod turns allowManualSettle on", async () => {
    await call("/internal/menu/open-now");
    rt.settings.allowManualSettle = true;
    const r = await call("/internal/menu/seed-test-stalls");
    expect(r.json.showToast).toMatchObject({ text: "TEST stalls are playtest-sub only" });
    expect(dump(rt.kv)).not.toMatch(/t2_test|TEST ·/);
  });

  test("a public sub refuses settle-now even when a mod turns allowManualSettle on: the open night is left untouched", async () => {
    await call("/internal/menu/open-now");
    rt.settings.allowManualSettle = true;
    const before = dump(rt.kv);
    expect(before).toMatch(/"open"/);
    const r = await call("/internal/menu/settle-now");
    expect(r.json.showToast).toMatchObject({ text: "settle-now runs only in a playtest sub with allowManualSettle on" });
    expect(dump(rt.kv)).toBe(before);
  });

  test("a sub named like the playtest sub but not on the allowlist is still refused", async () => {
    rt.ctx.subredditName = "semalam_market_dev2";
    rt.settings.allowManualSettle = true;
    const r = await call("/internal/menu/seed-test-stalls");
    expect(r.json.showToast).toMatchObject({ text: "TEST stalls are playtest-sub only" });
    expect(dump(rt.kv)).not.toMatch(/t2_test/);
  });

  test("the playtest sub with the setting off is refused too", async () => {
    rt.ctx.subredditName = "semalam_market_dev";
    rt.settings.allowManualSettle = false;
    const r = await call("/internal/menu/seed-test-stalls");
    expect(r.json.showToast).toMatchObject({ text: "TEST stalls are playtest-sub only" });
    expect(dump(rt.kv)).not.toMatch(/t2_test/);
  });

  test("control: the playtest sub with the setting on does write the TEST stalls (the harness can see a write)", async () => {
    rt.ctx.subredditName = "semalam_market_dev";
    await call("/internal/menu/open-now");
    rt.settings.allowManualSettle = true;
    const r = await call("/internal/menu/seed-test-stalls");
    expect(r.json.showToast).toMatchObject({ text: "3 TEST stalls sealed" });
    expect(dump(rt.kv)).toMatch(/t2_test1/);
  });
});
