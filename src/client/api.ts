export type InitState = {
  night: number;
  status: "open" | "counted" | "settled" | null;
  closesAt: number | null;
  counting: boolean;
  sealed: number;
  seedCommit: string | null;
  postId: string | null;
  last: { night: number; redditors: number; house: number; lantern: { label: string; house: boolean; carried: boolean } | null; resultHash: string; settleMs: number | null } | null;
  me: { sealedTonight: boolean; sealedNext: boolean; lastSealedNight: number | null; lastRank: number | null } | null;
  username: string | null;
  loggedIn: boolean;
  now: number;
};

export async function getInit(): Promise<InitState> {
  const r = await fetch("/api/init");
  if (!r.ok) throw new Error(`init ${r.status}`);
  return r.json();
}

export async function postSeal(preset: string): Promise<{ ok?: boolean; night?: number; counting?: boolean; error?: string }> {
  const r = await fetch("/api/seal", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ preset }) });
  return r.json();
}

export function countdown(closesAt: number | null, now: number): string {
  if (!closesAt) return "";
  const ms = Math.max(0, closesAt - now);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
}
