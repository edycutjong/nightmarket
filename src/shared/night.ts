// Night Market glue around the ported Semalam engine: identities, the nightly clock, policySetHash, presets.
// Pure functions only — shared by the server settle and the webview.
import { encodeAbiParameters, getAddress, keccak256, toBytes, type Hex } from "viem";
import { PRESETS, Policy, policyHash, canonical } from "./policy/index.ts";
import { run, SIM_VERSION, type Agent, type NightResult } from "./sim/index.ts";
import { HOUSE, HOUSE_SET_HASH, houseAgents } from "./sim/house.ts";
import { houseName } from "./sim/house-names.ts";
import { payoffOf } from "./tables.ts";

export { SIM_VERSION, HOUSE_SET_HASH };

export const CLOSE_UTC_HOUR = 8; // 08:00 UTC = 00:00 PST — "before bed" for a US panel
export const DAY_MS = 86_400_000;
export const CARRY_CAP = 21; // a sealed stall keeps trading until re-sealed or closed, at most 21 nights
export const INSTALL_LEAD_MS = 12 * 3_600_000; // Night 1 closes at the first 08:00 UTC ≥ 12 h after install

/** A redditor's sim id: 0x + last 40 hex of keccak256(utf8("nightmarket:" + t2_userId)). Usernames never enter a hash. */
export const playerId = (userId: string): Hex => `0x${keccak256(toBytes(`nightmarket:${userId}`)).slice(-40)}` as Hex;

/** The one shared practice id for Night N's practice (replays night N-1): same night for every cold visitor. */
export const practiceId = (settledNight: number): Hex =>
  `0x${keccak256(toBytes(`nightmarket:practice:${settledNight}`)).slice(-40)}` as Hex;

/** First 08:00 UTC at or after `fromMs`. */
export function nextCloseAtOrAfter(fromMs: number): number {
  const d = new Date(fromMs);
  const c = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), CLOSE_UTC_HOUR);
  return c >= fromMs ? c : c + DAY_MS;
}

/** market:anchor = Night 1's close: the first 08:00 UTC ≥ 12 h after `installMs`. */
export const anchorFor = (installMs: number): number => nextCloseAtOrAfter(installMs + INSTALL_LEAD_MS);

/** Night N closes at anchor + (N-1) days. Night 0 (house rehearsal) closes one day before Night 1. */
export const closesAt = (anchor: number, n: number): number => anchor + (n - 1) * DAY_MS;

/** Day-of-year (0-based, UTC) of a night's close — the streak bit offset. */
export function streakSlot(closeMs: number): { year: number; day: number } {
  const d = new Date(closeMs);
  const start = Date.UTC(d.getUTCFullYear(), 0, 1);
  return { year: d.getUTCFullYear(), day: Math.floor((closeMs - start) / DAY_MS) };
}

/**
 * policySetHash = keccak256(abi.encode((address, bytes32)[])) over every redditor stall, sorted by address.
 * Re-implemented from semalam packages/sim/src/round.ts policySetHash() (round.ts imports the drand beacon and is not
 * copied); same encoding, so the golden vectors still hold.
 */
export function policySetHash(rows: { account: Hex; policyHash: Hex }[]): Hex {
  const key = (r: { account: Hex }) => r.account.toLowerCase();
  const sorted = [...rows].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
  return keccak256(
    encodeAbiParameters(
      [{ type: "tuple[]", components: [{ type: "address" }, { type: "bytes32" }] }],
      [sorted.map((r) => [getAddress(r.account), r.policyHash] as const)],
    ),
  );
}

export { PRESET_KEYS, PRESET_LABEL, PRESET_READBACK, type PresetKey } from "./presets.ts";
import type { PresetKey } from "./presets.ts";

const SOURCE: Record<PresetKey, string> = {
  haggler: "generous-neighbour",
  "steady-hand": "steady-gatherer",
  pickpocket: "rob-the-rich",
  "tit-for-tat": "tit-for-tat",
};
export function presetPolicy(key: PresetKey): Policy {
  const src = PRESETS.find((p) => p.name === SOURCE[key]);
  if (!src) throw new Error(`preset ${key}: source ${SOURCE[key]} missing`);
  return Policy.parse({ ...src, name: key });
}

/** One stall in a night's field (stored as night:{N}:field). */
export type FieldStall = {
  id: Hex;
  policy: Policy;
  label: string; // u/name for redditors, house display name for house stalls
  house: boolean;
  carried: boolean; // lamp left on: not re-sealed for this night
  sealedNight: number; // night the policy was sealed for (house: 0)
  sealedAt: number; // ms (house: 0)
  userId?: string; // redditors only
};

/** What the public night (/api/night/:n) carries per stall: enough to re-run and to label it. */
export type PublicStall = Omit<FieldStall, "sealedAt" | "userId"> & { sealedAt?: number; userId?: string };

export const houseField = (): FieldStall[] =>
  HOUSE.agents.map((a) => ({ id: a.id, policy: a.policy, label: houseName(a.n), house: true, carried: false, sealedNight: 0, sealedAt: 0 }));

export type NightOutcome = {
  result: NightResult;
  policySetHash: Hex;
  settleMs: number;
};

/** Runs one night on the ported engine: redditors + the 30 house stalls, seed = the night's revealed seed. */
export function runNight(n: number, seed: Hex, field: readonly Pick<FieldStall, "id" | "policy" | "house">[], now: () => number = Date.now, trace = false, tableId?: string): NightOutcome {
  const redditors = field.filter((s) => !s.house);
  const psh = policySetHash(redditors.map((s) => ({ account: s.id, policyHash: policyHash(s.policy) })));
  const agents: Agent[] = [...redditors.map((s) => ({ id: s.id, policy: s.policy })), ...houseAgents()];
  const t0 = now();
  const result = run(agents, seed, { round: BigInt(n), drandRound: 0n, policySetHash: psh, houseSetHash: HOUSE_SET_HASH, trace, payoff: payoffOf(tableId) });
  return { result, policySetHash: psh, settleMs: now() - t0 };
}

export const seedCommit = (seed: Hex): Hex => keccak256(seed);

/** Validates a client-sent policy with the copied zod schema; returns canonical JSON. */
export function parsePolicy(raw: unknown): { policy: Policy; canonical: string } {
  const policy = Policy.parse(raw);
  return { policy, canonical: canonical(policy) };
}
