// Awning lettering (M8): the bare username for redditors, the stall name for house stalls. At 320 px (2 awnings per row,
// Bungee 12 px caps) an awning shows about 12–13 characters before the ellipsis, so two long names that start alike would
// read the same; those get a disambiguating tail ("LANTERNKE…42") so every rendered label in a field is unique.
export const AWNING_VISIBLE = 12;

const bare = (label: string) => label.replace(/^u\//, "");

/** Display text per stall, same order as the input. House names are short (≤ 16) and always shown in full. */
export function awningLabels(stalls: readonly { label: string; house: boolean }[], visible = AWNING_VISIBLE): string[] {
  const text = stalls.map((s) => (s.house ? s.label : bare(s.label)));
  const head = (t: string) => t.slice(0, visible).toUpperCase();
  const count = new Map<string, number>();
  text.forEach((t, i) => { if (!stalls[i].house && t.length > visible) count.set(head(t), (count.get(head(t)) ?? 0) + 1); });
  const out = text.map((t, i) => {
    if (stalls[i].house || t.length <= visible) return t;
    if ((count.get(head(t)) ?? 0) < 2) return t; // CSS ellipsis after ~12 caps is still unique
    return `${t.slice(0, visible - 3)}…${t.slice(-2)}`;
  });
  // last resort: equal tails too (rare) → append the stall's position
  const seen = new Map<string, number>();
  return out.map((t) => {
    const k = (t.length > visible ? t.slice(0, visible) : t).toUpperCase();
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    return n === 1 ? t : `${t.slice(0, visible - 3)}…${n}`;
  });
}
