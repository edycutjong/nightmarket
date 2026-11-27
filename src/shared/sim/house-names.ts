// Display names for the 30 frozen house stalls (house-set.json ids address(uint160(1..30))).
// Added by the Night Market port: policies, ids and HOUSE_SET_HASH are untouched; names are display-only.
export const HOUSE_NAMES: readonly string[] = Object.freeze([
  // pure 01–06
  "Rice Seller", "Kopi Tubruk", "Lamp Mender", "Kerak Telor", "Batik Scarves", "Phone Cases",
  // reciprocal 07–14
  "Martabak Manis", "Sate Ayam", "Es Cendol", "Pisang Goreng", "Kue Putu", "Bakso Cart", "Jamu Lady", "Siomay",
  // rank 15–22
  "Terang Bulan", "Gold Scales", "Toy Stall", "Durian King", "Fortune Teller", "Kite Seller", "Ring Toss", "Watch Repair",
  // timing 23–30
  "Night Fish", "Late Noodles", "Last Bus Snacks", "Candle Seller", "Moon Cakes", "Dawn Bread", "Sleepy Cat Café", "Closing Bell",
]);

/** house-NN (1-based) → display name. */
export const houseName = (n: number): string => HOUSE_NAMES[n - 1] ?? `house-${String(n).padStart(2, "0")}`;
