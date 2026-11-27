// The four market tickets (display only). Policies: night.ts presetPolicy() maps them onto Semalam's own PRESETS.
/** The four market tickets, mapped onto Semalam's own presets (rules unchanged, names renamed). */
export const PRESET_KEYS = ["haggler", "steady-hand", "pickpocket", "night-watch"] as const;
export type PresetKey = (typeof PRESET_KEYS)[number];
export const PRESET_LABEL: Record<PresetKey, string> = {
  haggler: "Haggler",
  "steady-hand": "Steady Hand",
  pickpocket: "Pickpocket",
  "night-watch": "Night Watch",
};
export const PRESET_READBACK: Record<PresetKey, string> = {
  haggler: "Opens by trading, keeps trading with anyone who traded back, shuts the stall on thieves.",
  "steady-hand": "Works its own stall all night. Never trades, never steals.",
  pickpocket: "Robs anyone richer, then guards after being robbed.",
  "night-watch": "Trades with honest stalls, guards against thieves, robs back whoever robbed it.",
};
