/** TEST stalls, manual settle and close-every-tick only ever run in a playtest sub (name ends in _dev), never the demo sub. */
export const isPlaytestSub = (name: string | undefined): boolean => !!name && /_dev$/i.test(name);
