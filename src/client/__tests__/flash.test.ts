import { describe, expect, test } from "vitest";
import { flashTurns, MAX_FLASHES, MIN_FLASH_MS, schedule } from "../ui";

type B = Parameters<typeof flashTurns>[0][number];
const robbed = (t: number) => ({ t, kind: "robbed", delta: -2 }) as unknown as B;

describe("theft flash rate limit (photosensitivity, WCAG 2.3.1)", () => {
  test("thefts on consecutive turns never flash faster than 3 Hz and at most 8 times a night", () => {
    const beats = Array.from({ length: 36 }, (_, k) => robbed(150 + k)); // a Pickpocket practice night: robbed on 36 turns in a row
    const sched = schedule(beats, 300);
    const keep = [...flashTurns(beats, sched, 6500)].sort((a, b) => a - b);
    const ms = (turn: number) => (sched.cum[turn - 1] / sched.total) * 6500;
    expect(keep.length).toBeGreaterThan(0);
    expect(keep.length).toBeLessThanOrEqual(MAX_FLASHES);
    for (let k = 1; k < keep.length; k++) expect(ms(keep[k]) - ms(keep[k - 1])).toBeGreaterThanOrEqual(MIN_FLASH_MS);
    expect(1000 / MIN_FLASH_MS).toBeLessThanOrEqual(3);
  });
  test("well-spaced thefts all flash", () => {
    const beats = [robbed(10), robbed(120), robbed(250)];
    expect(flashTurns(beats, schedule(beats, 300), 6500)).toEqual(new Set([10, 120, 250]));
  });
});
