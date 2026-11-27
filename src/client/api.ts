import type { Hex } from "viem";
import type { PublicStall } from "../shared/night.ts";
import type { Policy } from "../shared/policy/index.ts";
import type { Suggestion } from "../shared/whatif.ts";

export type Awning = { label: string; house: boolean; rank: number; coins: number };
export type InitState = {
  night: number;
  status: "open" | "counted" | "settled" | null;
  closesAt: number | null;
  counting: boolean;
  sealed: number;
  seedCommit: string | null;
  tableId: string;
  postId: string | null;
  last: { night: number; redditors: number; house: number; lantern: { label: string; house: boolean; carried: boolean } | null; resultHash: string; settleMs: number | null } | null;
  me: {
    id: Hex;
    sealedTonight: boolean;
    sealedNext: boolean;
    lastSealedNight: number | null;
    lastRank: number | null;
    policy: Policy | null;
    stats?: { nights?: string; bestRank?: string; lanterns?: string };
    streak: number;
    closed: boolean;
    lampLeftOn: number | null;
    keepable: boolean;
  } | null;
  street: { awnings: Awning[]; lamps: { h: 0 | 1; b: number }[]; size: number; redditors: number; carry: number } | null;
  username: string | null;
  loggedIn: boolean;
  now: number;
};

export type NightRecord = {
  night: number;
  meta: { seedCommit: Hex; closesAt: number; status: string; tableId: string };
  seed: Hex;
  field: PublicStall[];
  result: { ranking: { id: Hex; coins: number; steals: number; rank: number; house: boolean }[]; resultHash: Hex; redditors: number; house: number; lantern: { id: Hex; label: string; house: boolean; carried: boolean } | null } | null;
};

export type SealReply = { ok?: boolean; night?: number; counting?: boolean; from?: number; streakDay?: number; streak?: number; userFlair?: string | null; error?: string };

async function json<T>(r: Response, what: string): Promise<T> {
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `${what} ${r.status}`);
  }
  return r.json() as Promise<T>;
}

// The HTML starts /api/init before the bundle has parsed (window.__nmInit); consume it once, then always fetch fresh.
type EarlyInit = Promise<Response | null>;
export const getInit = () => {
  const w = window as unknown as { __nmInit?: EarlyInit };
  const early = w.__nmInit;
  w.__nmInit = undefined;
  const fresh = () => fetch("/api/init");
  return (early ? early.then((r) => (r && r.ok ? r : fresh())) : fresh()).then((r) => json<InitState>(r, "init"));
};
export const getNight = (n: number) => fetch(`/api/night/${n}`).then((r) => json<NightRecord>(r, "night"));
export const getSuggest = (preset: string, night?: number) =>
  fetch(`/api/suggest?preset=${encodeURIComponent(preset)}${night !== undefined ? `&night=${night}` : ""}`).then((r) => json<Suggestion & { night: number; preset: string }>(r, "suggest"));

const post = (path: string, body?: unknown) =>
  fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) }).then((r) =>
    r.json().catch(() => ({ error: `${path} ${r.status}` })),
  ) as Promise<SealReply>;

export const postSeal = (b: { preset?: string; policy?: Policy }) => post("/api/seal", b);
export const postKeep = () => post("/api/keep");
export const postClose = () => post("/api/close");

export function countdown(closesAt: number | null, now: number): string {
  if (!closesAt) return "";
  const ms = Math.max(0, closesAt - now);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
}

/** close + 15 min in the viewer's local time ("results by 3:15 PM") */
/** "results by 3:15 PM" — and once that time has passed (a late settle), an honest "results any minute now", never a past time. */
export const resultsBy = (closesAt: number | null, now: number = Date.now()) => {
  if (!closesAt) return "results soon";
  const by = closesAt + 15 * 60_000;
  if (now >= by + 105 * 60_000) return "results are running late"; // 2 h after the close: say so, don't keep promising
  return by <= now ? "results any minute now" : `results by ${new Date(by).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
};

/** A server/network error string becomes a sentence a player can act on: the server's own short sentences pass through; technical or validation text (stack-ish, network, JSON, status codes, zod) becomes the fallback. */
/** humanError for a line that sits next to its own retry button: no "tap again", no closing period (the UI adds the break). */
export const humanErrorBeside = (e: string | undefined, fallback: string): string =>
  humanError(e, fallback).replace(/ — check your connection and tap again\.$/, "").replace(/\.$/, "");

export function humanError(e: string | undefined, fallback: string): string {
  if (!e) return fallback;
  // a status code at either end is our own transport text ("/api/seal 500", "init 500", "night 403"), never a sentence
  if (/^(Error|TypeError)|fetch|network|failed to|json|abort|^\W*\d{3}\b|\b[1-5]\d\d$/i.test(e)) return `${fallback} — check your connection and tap again.`;
  if (/^invalid policy/i.test(e)) return fallback; // zod detail is for the log, not the player
  return e.length <= 100 && /\s/.test(e) ? e : fallback;
}
