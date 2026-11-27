// Local preview of the built webview (dist/client) against the REAL market code on an in-memory Redis — for layout and
// flow checks before the app is on Reddit. It is not the Reddit runtime: no Devvit context, no flair, no real redditors.
// The fixture stalls below are local test data only (never shown in a live night).
//   npx vite build && npx tsx scripts/preview.ts [port]      then open http://localhost:<port>/game.html
//   GET /__as/<name>  switch the viewer (t2_<name>); /__as/- = logged out.  GET /__settle  settles the open night.
//   PREVIEW_FIELD=house  seeds no fixture stalls: the 30 house stalls only, as on a real first night (README b-roll capture).
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { extname, join, normalize } from "node:path";
import { FakeKV, FakeReddit, seq } from "../src/server/__tests__/fakes.ts";
import { closeStall, nightRecord, seal, tick, KEYS, type MarketOpts } from "../src/server/market.ts";
import { afterSeal, initView, suggestionFor } from "../src/server/loop.ts";
import { presetPolicy, parsePolicy, PRESET_KEYS, type PresetKey } from "../src/shared/night.ts";

const port = Number(process.argv[2] ?? 5180);
const root = join(import.meta.dirname, "..", "dist", "client");
const kv = new FakeKV();
const rd = new FakeReddit();
const randomSeed = seq();
let clock = Date.UTC(2026, 10, 27, 12, 0);
const o = (): MarketOpts => ({ now: clock, clock: () => clock, randomSeed, log: (l) => console.log(l) });
let viewer: string | undefined = undefined;

const FIXTURE: [string, PresetKey][] = [
  ["lanternkeeper_2042", "pickpocket"], ["bob", "haggler"], ["cici_night", "tit-for-tat"], ["dewi", "steady-hand"],
  ["eko", "pickpocket"], ["fajar", "haggler"], ["gita", "tit-for-tat"], ["lanternkeeper_1999", "pickpocket"],
  ["indra", "haggler"], ["joko", "steady-hand"], ["ana", "tit-for-tat"],
];

async function settle() {
  const meta = await kv.hGetAll(KEYS.meta(Number(await kv.get(KEYS.current))));
  clock = Math.max(clock, Number(meta.closesAt) + 1000);
  return tick(kv, rd, o());
}

const HOUSE_ONLY = process.env.PREVIEW_FIELD === "house";

async function seedMarket() {
  await tick(kv, rd, o());
  if (HOUSE_ONLY) return;
  for (const [i, [name, preset]] of FIXTURE.entries()) {
    clock += 1000;
    await seal(kv, `t2_${name}`, name, presetPolicy(preset), o());
    if (i === 0) clock += 0;
  }
  await settle(); // Night 1 settles → Night 2 open
  clock += 3_600_000;
  for (const [name, preset] of FIXTURE.slice(0, 4)) await seal(kv, `t2_${name}`, name, presetPolicy(preset), o());
}

const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".woff": "font/woff", ".map": "application/json" };
const send = (res: import("node:http").ServerResponse, code: number, body: unknown) => {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${port}`);
  const p = url.pathname;
  const body = async () => {
    let raw = "";
    for await (const c of req) raw += c;
    return raw ? JSON.parse(raw) : {};
  };
  try {
    if (p.startsWith("/__as/")) {
      const n = decodeURIComponent(p.slice(6));
      viewer = n === "-" ? undefined : `t2_${n}`;
      return send(res, 200, { viewer });
    }
    if (p === "/__settle") return send(res, 200, await settle());
    if (p === "/api/init") return send(res, 200, { ...(await initView(kv, viewer, o())), username: viewer?.slice(3) ?? null, loggedIn: !!viewer });
    if (p.startsWith("/api/night/")) {
      const r = await nightRecord(kv, Number(p.split("/").pop()));
      return r.status === 200 ? send(res, 200, r.body) : send(res, r.status, { error: "not public" });
    }
    if (p === "/api/suggest") {
      const k = url.searchParams.get("preset") as PresetKey;
      if (!PRESET_KEYS.includes(k)) return send(res, 400, { error: "unknown preset" });
      const nq = url.searchParams.get("night");
      return send(res, 200, await suggestionFor(kv, k, o(), nq === null ? undefined : Number(nq)));
    }
    if (p === "/api/seal" || p === "/api/keep") {
      if (!viewer) return send(res, 401, { error: "log in to seal a stall" });
      const b = await body();
      const stall = await kv.hGetAll(KEYS.stall(viewer));
      const policy = p === "/api/keep" ? JSON.parse(stall.policy) : b.preset ? presetPolicy(b.preset) : parsePolicy(b.policy).policy;
      const r = await seal(kv, viewer, viewer.slice(3), policy, o());
      const f = await afterSeal(kv, rd, viewer, viewer.slice(3), r.night, o());
      return send(res, 200, { ok: true, ...r, streak: f.streak, userFlair: f.userFlair ?? null });
    }
    if (p === "/api/close") {
      if (!viewer) return send(res, 401, { error: "log in first" });
      await closeStall(kv, viewer, o());
      return send(res, 200, { ok: true });
    }
    const file = normalize(join(root, p === "/" ? "game.html" : p));
    if (!file.startsWith(root)) return send(res, 403, {});
    const data = await readFile(file);
    const type = TYPES[extname(file)] ?? "application/octet-stream";
    // PREVIEW_GZIP=1 mimics a CDN that compresses text assets (UNVERIFIED for Reddit's webview host: check content-encoding there).
    if (process.env.PREVIEW_GZIP && /gzip/.test(String(req.headers["accept-encoding"] ?? "")) && /^(text\/|application\/(javascript|json))/.test(type)) {
      res.writeHead(200, { "content-type": type, "content-encoding": "gzip", vary: "accept-encoding" });
      return res.end(gzipSync(data));
    }
    res.writeHead(200, { "content-type": type });
    res.end(data);
  } catch (e) {
    send(res, (e as NodeJS.ErrnoException).code === "ENOENT" ? 404 : 500, { error: String((e as Error).message) });
  }
}).listen(port, async () => {
  await seedMarket();
  console.log(`PREVIEW http://localhost:${port}/game.html  (night ${await kv.get(KEYS.current)}, ${HOUSE_ONLY ? 0 : FIXTURE.length} fixture stalls)`);
});
