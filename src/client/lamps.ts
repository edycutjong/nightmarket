// The launch card's lamp string (design.md §5 signature element): one petromax per stall on a sagging wire, in street order.
// Pure geometry so it is testable and the SVG stays dumb. Brightness b is the server's 1..9 by last night's final rank.

export type StreetLamp = { h: 0 | 1; b: number };
export type LampSpot = { x: number; y: number; glass: number; house: boolean; i: number };

export const LAMP_STEP = 16; // viewBox units per lamp (the lamp body is 15 wide)
export const LAMP_H = 30; // hook → tank bottom
export const LAMP_SAG = 8; // wire sag at the middle
/** At most this many lamps on the feed card: 41 lamps at 320 px drew each one ~7 px wide (a texture, not lamps). 24 still drew ~10 px lamps (P2a round 2); 16 draws ~14 px.
 *  Street order puts redditors first, so the cap trims house stalls first; the rest is counted on the wire as "+N". */
export const LAMP_MAX = 16;
export const LABEL_W = 34; // viewBox room after the last lamp for the "+N" count

/** The lamps the strip draws and how many it leaves to the "+N" label. */
export function capLamps<T>(lamps: readonly T[], max = LAMP_MAX): { shown: T[]; extra: number } {
  const shown = lamps.slice(0, Math.max(0, max));
  return { shown, extra: lamps.length - shown.length };
}

/** x/y of every lamp hook on the wire, and its glass opacity (0.25 dim … 1 brightest). */
export function lampSpots(lamps: readonly StreetLamp[]): { w: number; h: number; spots: LampSpot[] } {
  const n = Math.max(1, lamps.length);
  const w = n * LAMP_STEP;
  const spots = lamps.map((l, i) => {
    const t = (i + 0.5) / n;
    const b = Math.min(9, Math.max(1, Math.round(l.b || 1)));
    return { i, x: +(t * w).toFixed(2), y: +(3 + LAMP_SAG * 4 * t * (1 - t)).toFixed(2), glass: +(0.25 + ((b - 1) / 8) * 0.75).toFixed(3), house: l.h === 1 };
  });
  return { w, h: 3 + LAMP_SAG + LAMP_H + 2, spots };
}

/** The wire: a quadratic through both posts whose curve passes exactly through every lamp hook. */
export const wirePath = (w: number) => `M0 3 Q${w / 2} ${3 + LAMP_SAG * 2} ${w} 3`;
