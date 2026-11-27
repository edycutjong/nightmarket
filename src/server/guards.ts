/**
 * Playtest-only features (TEST stalls, settle-now, close-every-tick, platform probes) run ONLY in these subreddits.
 * A hard-coded allowlist, so a mis-set app setting can never put TEST stalls or fast closes into the public demo sub.
 * Add the real playtest sub here once `devvit playtest` has created it.
 */
export const PLAYTEST_SUBS: readonly string[] = Object.freeze(["semalam_market_dev"]);

export const isPlaytestSub = (name: string | undefined): boolean =>
  !!name && PLAYTEST_SUBS.some((s) => s.toLowerCase() === name.toLowerCase());
